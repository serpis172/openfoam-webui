import asyncio
import hmac
import json
import logging
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

import redis
import redis.asyncio as aioredis
from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field, ValidationError

from app.case_series import forces_csv, residuals_csv
from app.celery_app import celery_app
from app.config import settings
from app.fsutil import read_json_or_500, write_text_atomic
from app.logs import tail_lines
from app.models import CaseConfig
from app.residuals import parse_latest_residuals
from app import sessions
from app.security import safe_join, validate_case_id

router = APIRouter(tags=["jobs"])


class RunRequest(BaseModel):
    case_id: str
    processors: int | None = Field(default=None, ge=1, le=64)


def redis_client():
    return redis.Redis.from_url(settings.redis_url)


def make_async_redis():
    return aioredis.Redis.from_url(settings.redis_url)


LOCK_PREFIX = "lock:case:"  # stessa chiave di worker/case_lock.py
# Marcatore scritto dal worker quando run_step ferma il process group su
# richiesta di cancel (vedi worker/tasks.py): il task chiude comunque in
# FAILURE, questo dice alla UI che l'errore e' un annullamento volontario.
CANCELLED_PREFIX = "cancelled:"


def ensure_case_free(case_id: str) -> None:
    """409 immediato se il caso ha gia' un job (ROADMAP 1.4). Il controllo
    autoritativo resta nel worker (SET NX): questo evita solo di mettere in
    coda un job destinato a fallire."""
    try:
        busy = redis_client().exists(f"{LOCK_PREFIX}{case_id}")
    except redis.RedisError:
        return  # Redis non raggiungibile: lo scoprira' send_task con un errore chiaro
    if busy:
        raise HTTPException(status_code=409, detail="Simulazione già in corso su questo caso")


# TTL del lock preso dall'API per una singola scrittura. Corto di
# proposito: se la API muore a meta' scrittura il caso torna libero in un
# minuto invece di restare bloccato (gli upload lo rinnovano a ogni chunk).
API_LOCK_TTL_SECONDS = 60

_RELEASE_LOCK_SCRIPT = """
if redis.call('get', KEYS[1]) == ARGV[1] then
    return redis.call('del', KEYS[1])
end
return 0
"""


class CaseWriteLock:
    """Handle del lock del caso tenuto dall'API durante una scrittura.

    ``refresh()`` allunga il TTL: serve agli upload, dove la scrittura dura
    quanto la rete del client e non pochi millisecondi.
    """

    def __init__(self, client, key: str, token: str, ttl: int):
        self._client = client
        self._key = key
        self._token = token
        self._ttl = ttl

    def refresh(self) -> None:
        try:
            self._client.expire(self._key, self._ttl)
        except redis.RedisError:
            pass

    def release(self) -> None:
        try:
            self._client.eval(_RELEASE_LOCK_SCRIPT, 1, self._key, self._token)
        except redis.RedisError:
            pass


class _NoLock:
    """Sostituto quando Redis non e' raggiungibile: niente da rilasciare."""

    def refresh(self) -> None:
        pass

    def release(self) -> None:
        pass


@contextmanager
def case_write_lock(case_id: str, ttl: int = API_LOCK_TTL_SECONDS):
    """Tiene il lock Redis del caso per tutta una scrittura dell'API.

    ``ensure_case_free`` controlla e poi la richiesta scrive: tra il
    controllo e la scrittura il worker poteva acquisire lo stesso lock e far
    partire un job, che trovava il file riscritto sotto i piedi (classico
    check-then-act). Qui la chiave ``lock:case:<id>`` - la stessa del worker
    (``worker/case_lock.py``) - si acquisisce e si tiene fino alla fine della
    scrittura, quindi o ce l'ha l'API o ce l'ha il job, mai entrambi.

    Con Redis irraggiungibile il controllo non e' verificabile: si prosegue
    senza lock, come faceva ``ensure_case_free`` (il worker in quel momento
    non puo' comunque ricevere ordini).
    """
    client = redis_client()
    key = f"{LOCK_PREFIX}{case_id}"
    token = uuid.uuid4().hex

    try:
        acquired = client.set(key, token, nx=True, ex=ttl)
    except redis.RedisError:
        yield _NoLock()
        return

    if not acquired:
        raise HTTPException(status_code=409, detail="Simulazione già in corso su questo caso")

    lock = CaseWriteLock(client, key, token, ttl)
    try:
        yield lock
    finally:
        lock.release()


def cancelled_jobs(job_ids: list[str]) -> set[str]:
    """Sottoinsieme di ``job_ids`` fermati da un cancel esplicito.

    Una sola pipeline Redis: la dashboard puo' elencare fino a 50 run e un
    EXISTS per run sarebbe 50 round trip a ogni refresh.
    """
    if not job_ids:
        return set()
    try:
        pipe = redis_client().pipeline()
        for job_id in job_ids:
            pipe.exists(f"{CANCELLED_PREFIX}{job_id}")
        return {job_id for job_id, hit in zip(job_ids, pipe.execute()) if hit}
    except redis.RedisError:
        return set()


def load_validated_config(case_dir: Path, processors: int | None) -> dict:
    """Rilegge config.json e lo rivalida con CaseConfig: config.json si puo'
    riscrivere a mano dall'editor di testo, e un valore rotto deve fermarsi
    qui con 422 e un messaggio, non nel worker dopo la coda."""
    config_file = case_dir / "config.json"
    if not config_file.exists():
        raise HTTPException(status_code=400, detail="Configurazione mancante")
    try:
        raw = json.loads(config_file.read_text())
        if processors:
            raw.setdefault("mesh", {})["processors"] = processors
        CaseConfig.model_validate(raw)
    except (json.JSONDecodeError, ValidationError) as exc:
        detail = exc.errors() if isinstance(exc, ValidationError) else f"config.json non valido: {exc}"
        raise HTTPException(status_code=422, detail=detail if isinstance(detail, str) else "; ".join(
            f"{'.'.join(str(x) for x in e['loc'])}: {e['msg']}" for e in detail))
    if processors:
        config_file.write_text(json.dumps(raw, indent=2))
    return raw


def case_dir_or_404(case_id: str) -> Path:
    validate_case_id(case_id)
    case_dir = safe_join(settings.cases_root, case_id)

    if not case_dir.exists():
        raise HTTPException(status_code=404, detail="Caso non trovato")

    return case_dir


def record_run(case_dir: Path, job_id: str, kind: str, processors: int | None):
    """Storico run per il caso: prima c'era solo last_job_id (un job
    singolo), niente storico. RunsTable nel frontend si aspettava una
    lista di run e riceveva invece file di log - crash garantito al
    primo log scritto. Tenuto qui, non in un DB a parte: e' coerente
    col resto (case.json e' gia' la fonte di verita' per i metadati)."""
    meta_file = case_dir / "case.json"
    if not meta_file.exists():
        return

    meta = read_json_or_500(meta_file, "case.json")
    meta["last_job_id"] = job_id

    runs = meta.setdefault("runs", [])
    runs.append({
        "job_id": job_id,
        "kind": kind,
        "processors": processors,
        "dispatched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    })
    meta["runs"] = runs[-50:]  # tetto per non far crescere case.json all'infinito

    write_text_atomic(meta_file, json.dumps(meta, indent=2))


# Celery ha 4 stati grezzi (PENDING/STARTED/SUCCESS/FAILURE, + REVOKED
# su cancel); il frontend vuole una granularita' piu' leggibile legata
# allo step corrente, che run_step() gia' scrive in result.info["step"].
def _map_run_status(
    celery_state: str, kind: str, step: str | None, cancelled: bool = False
) -> str:
    # Il cancel e' cooperativo: il worker ferma il process group e solleva,
    # quindi Celery chiude il task in FAILURE. Senza il marcatore Redis un
    # annullamento volontario apparirebbe come errore in dashboard.
    if cancelled:
        return "cancelled"
    if celery_state == "PENDING":
        return "queued"
    if celery_state == "SUCCESS":
        return "completed"
    if celery_state == "FAILURE":
        return "failed"
    if celery_state == "REVOKED":
        return "cancelled"
    # "RUNNING" e' lo stato custom che run_step scrive a ogni passo (sovrascrive
    # STARTED): prima non veniva mappato e ogni run restava "preparing".
    if celery_state in ("STARTED", "RUNNING"):
        if kind == "mesh":
            return "meshing"
        if step in ("blockMesh", "snappyHexMesh", "surfaceFeatureExtract", "checkMesh"):
            return "meshing"
        if step == "foamToVTK":
            return "postprocessing"
        return "running"
    return "preparing"


def enforce_job_rate_limit(case_id: str) -> None:
    """Finestra fissa di un minuto per caso, contata su Redis.

    Non e' un sistema anti-abuso completo: evita che un doppio clic o un
    loop del client riempiano la coda Celery con lo stesso caso. Con Redis
    irraggiungibile non blocca nulla (il worker non partirebbe comunque).
    """
    try:
        client = redis_client()
        key = f"ratelimit:jobs:{case_id}:{int(time.time() // 60)}"
        count = client.incr(key)
        if count == 1:
            client.expire(key, 120)
    except redis.RedisError:
        return
    if count > settings.job_rate_limit_per_minute:
        raise HTTPException(
            status_code=429,
            detail="Troppi avvii di job in un minuto su questo caso: attendi e riprova",
        )


def _dispatch(task_name: str, kind: str, payload: RunRequest) -> dict:
    case_dir = case_dir_or_404(payload.case_id)
    enforce_job_rate_limit(payload.case_id)
    # lock tenuto dal controllo fino alla registrazione della run: due POST
    # /run concorrenti non possono piu' riscrivere config.json (processors)
    # l'una sotto l'altra, e il worker non puo' partire in mezzo.
    with case_write_lock(payload.case_id):
        load_validated_config(case_dir, payload.processors)
        task = celery_app.send_task(task_name, args=[payload.case_id])
        record_run(case_dir, task.id, kind, payload.processors)

    return {"job_id": task.id, "case_id": payload.case_id}


@router.post("/run")
def run_case(payload: RunRequest):
    return _dispatch("tasks.run_openfoam_case", "run", payload)


@router.post("/mesh")
def run_mesh_only(payload: RunRequest):
    """Job leggero: solo mesh + checkMesh + preview WebGL, niente solve.
    Usato dal wizard/workspace per far vedere la mesh prima che l'utente
    si impegni in una run che può durare ore."""
    return _dispatch("tasks.generate_mesh_only", "mesh", payload)


@router.get("/{job_id}")
def job_status(job_id: str):
    result = celery_app.AsyncResult(job_id)

    info = result.info if isinstance(result.info, dict) else {"message": str(result.info)}

    return {
        "job_id": job_id,
        "state": result.state,
        "cancelled": job_id in cancelled_jobs([job_id]),
        "info": info,
    }


@router.get("/case/{case_id}/runs")
def list_runs(case_id: str):
    """Storico run del caso, stato live per ciascuna (Celery AsyncResult
    non e' persistito da nessuna parte se non lo interroghi tu)."""
    case_dir = case_dir_or_404(case_id)
    meta_file = case_dir / "case.json"

    if not meta_file.exists():
        return {"case_id": case_id, "runs": []}

    meta = read_json_or_500(meta_file, "case.json")
    runs = []
    cancelled = cancelled_jobs([e["job_id"] for e in meta.get("runs", [])])

    for entry in reversed(meta.get("runs", [])):
        result = celery_app.AsyncResult(entry["job_id"])
        info = result.info if isinstance(result.info, dict) else {}
        step = info.get("step") if isinstance(info, dict) else None

        runs.append({
            "id": entry["job_id"],
            "case_id": case_id,
            "kind": entry.get("kind", "run"),
            "status": _map_run_status(
                result.state, entry.get("kind", "run"), step,
                cancelled=entry["job_id"] in cancelled,
            ),
            "current_step": step,
            "processors": entry.get("processors"),
            "started_at": entry.get("dispatched_at"),
            "finished_at": result.date_done.strftime("%Y-%m-%dT%H:%M:%SZ") if result.date_done else None,
            "error": str(result.info) if result.state == "FAILURE" else None,
        })

    return {"case_id": case_id, "runs": runs}


@router.delete("/case/{case_id}/runs/{run_id}")
def delete_run(case_id: str, run_id: str):
    """Rimuove una run dallo storico del caso.

    Le run non hanno una cartella propria: i file sono condivisi nel caso
    (log.*, VTK/, processor*). Quindi si elimina solo la voce in case.json
    e si aggiorna last_job_id. Una run in corso o in coda non si tocca.
    """
    case_dir = case_dir_or_404(case_id)
    meta_file = case_dir / "case.json"
    if not meta_file.exists():
        raise HTTPException(status_code=404, detail="case.json mancante")

    with case_write_lock(case_id):
        meta = read_json_or_500(meta_file, "case.json")
        runs = meta.get("runs", [])
        entry = next((r for r in runs if r.get("job_id") == run_id), None)
        if entry is None:
            raise HTTPException(status_code=404, detail="Run non trovata")

        result = celery_app.AsyncResult(run_id)
        if result.state in ("PENDING", "STARTED", "RUNNING", "RETRY"):
            raise HTTPException(
                status_code=409, detail="Run ancora in corso: annullala prima di eliminarla"
            )

        meta["runs"] = [r for r in runs if r.get("job_id") != run_id]
        remaining = [r["job_id"] for r in meta["runs"]]
        meta["last_job_id"] = remaining[-1] if remaining else None
        meta["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        write_text_atomic(meta_file, json.dumps(meta, indent=2))

    return {"status": "deleted", "case_id": case_id, "run_id": run_id}


@router.post("/{job_id}/cancel")
def cancel_job(job_id: str):
    # Cancellazione cooperativa: il worker legge il flag ogni 250 ms in
    # run_step e termina il process group di OpenFOAM. NON si usa
    # revoke(terminate=True): ucciderebbe il processo Celery prima che
    # possa fermare mpirun/solver, lasciandoli orfani a consumare CPU.
    # revoke senza terminate basta per un job ancora in coda.
    r = redis_client()
    r.setex(f"cancel:{job_id}", 86400, "1")
    celery_app.control.revoke(job_id)

    return {
        "job_id": job_id,
        "status": "cancel_requested",
    }


@router.get("/case/{case_id}/residuals")
def case_residuals(case_id: str):
    case_dir = case_dir_or_404(case_id)
    residuals = parse_latest_residuals(case_dir)

    return {
        "case_id": case_id,
        "residuals": residuals,
    }


@router.get("/case/{case_id}/export/{kind}.csv")
def case_export(case_id: str, kind: str):
    """Serie temporali in CSV: `kind` = `forces` oppure `residuals`.

    Il CSV si genera qui e non nel browser: i sorgenti sono file di testo sul
    server (`postProcessing/forces/*/forces.dat`, `residuals.json`) che il
    frontend non ha, e un download diretto evita di trasferire due volte gli
    stessi numeri (prima come JSON, poi come CSV).
    """
    case_dir = case_dir_or_404(case_id)

    builders = {
        "forces": forces_csv,
        "residuals": residuals_csv,
    }

    builder = builders.get(kind)
    if builder is None:
        raise HTTPException(
            status_code=404,
            detail=f"Esportazione {kind!r} non disponibile (ammesse: {', '.join(sorted(builders))})",
        )

    return PlainTextResponse(
        builder(case_dir),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{case_id}-{kind}.csv"',
            # I numeri cambiano a ogni run: nessuna cache intermedia.
            "Cache-Control": "no-store",
        },
    )


@router.get("/case/{case_id}/logs")
def case_logs(case_id: str):
    case_dir = case_dir_or_404(case_id)
    logs = []

    # ponytail: prima ritornava solo {name, size}, nessun contenuto.
    # LogConsole nel frontend leggeva log.content, sempre undefined,
    # mostrava JSON grezzo invece dell'output reale del solver. Include
    # la coda di ogni log direttamente qui: evita N+1 richieste al
    # dedicato /log/{name} per ogni file.
    for log in sorted(case_dir.glob("log.*")):
        logs.append({
            "name": log.name,
            "size": log.stat().st_size,
            "tail": tail_lines(log, 100),
        })

    return {
        "case_id": case_id,
        "logs": logs,
    }


@router.get("/case/{case_id}/log/{log_name}")
def case_log_content(case_id: str, log_name: str, tail: int = 200):
    case_dir = case_dir_or_404(case_id)
    log_path = safe_join(case_dir, log_name)

    if not log_path.exists() or not log_path.is_file():
        raise HTTPException(status_code=404, detail="Log non trovato")

    return {
        "log": log_name,
        "tail": tail_lines(log_path, max(1, min(tail, 5000))),
    }


@router.get("/case/{case_id}/report")
def case_report(case_id: str):
    case_dir = case_dir_or_404(case_id)
    report_file = case_dir / "postProcessing/report.json"

    if not report_file.exists():
        return {
            "case_id": case_id,
            "report": None,
        }

    # il report lo scrive il worker: un file troncato da una run interrotta
    # non deve diventare un 500 senza spiegazione per la pagina Risultati.
    try:
        report = json.loads(report_file.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        logging.exception("report.json non leggibile: %s", exc)
        return {
            "case_id": case_id,
            "report": None,
            "error": "report.json non leggibile",
        }

    return {
        "case_id": case_id,
        "report": report,
    }


@router.get("/case/{case_id}/mesh-report")
def case_mesh_report(case_id: str):
    """Stats della mesh (celle, non-ortogonalità, skewness, stato del
    preview) scritte subito dopo il meshing, senza aspettare una run
    completa: sono già disponibili anche solo dopo POST /jobs/mesh."""
    case_dir = case_dir_or_404(case_id)
    report_file = case_dir / "postProcessing/mesh_report.json"

    if not report_file.exists():
        return {"case_id": case_id, "mesh_report": None}

    try:
        mesh_report = json.loads(report_file.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        logging.exception("mesh_report.json non leggibile: %s", exc)
        return {
            "case_id": case_id,
            "mesh_report": None,
            "error": "mesh_report.json non leggibile",
        }

    return {
        "case_id": case_id,
        "mesh_report": mesh_report,
    }


@router.get("/case/{case_id}/stream")
def case_stream(request: Request, case_id: str):
    case_dir = case_dir_or_404(case_id)

    async def event_stream():
        # ponytail: async + asyncio.sleep, non thread bloccato per client.
        # Disconnect check + tetto ore evita stream orfani infiniti.
        max_iterations = 3600  # ~2h a 2s/iterazione, poi il client rifà GET
        for _ in range(max_iterations):
            if await request.is_disconnected():
                break

            logs = sorted(case_dir.glob("log.*"))
            payload = {"case_id": case_id, "logs": []}

            for log in logs[-3:]:
                payload["logs"].append({"name": log.name, "tail": tail_lines(log, 20)})

            yield f"data: {json.dumps(payload)}\n\n"
            await asyncio.sleep(2)

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.websocket("/case/{case_id}/ws")
async def case_ws(websocket: WebSocket, case_id: str):
    """Eventi live del caso (ROADMAP 2.2): il worker pubblica log, residui e
    cambi di step su un canale Redis Pub/Sub; qui li si inoltra al client.

    Autenticazione: i browser non possono impostare header su una WebSocket,
    quindi la chiave API arriva come PRIMO messaggio ``{"type":"auth","api_key":..}``
    (e non in query string, che finirebbe in log e cronologia)."""
    await websocket.accept()
    try:
        validate_case_id(case_id)
        case_dir = safe_join(settings.cases_root, case_id)
        if not case_dir.is_dir():
            await websocket.close(code=4404)
            return

        # Sessione a cookie (login) oppure, per script e CI, la chiave API
        # come primo messaggio: il browser manda il cookie da solo su una
        # WebSocket stessa-origine, un header custom no.
        session_ok = sessions.get_session(websocket.cookies.get(sessions.SESSION_COOKIE)) is not None
        if not session_ok and settings.api_key:
            first = await asyncio.wait_for(websocket.receive_json(), timeout=5)
            key = str(first.get("api_key", "")) if isinstance(first, dict) else ""
            if not hmac.compare_digest(key, settings.api_key):
                await websocket.close(code=4401)
                return
        elif not session_ok and sessions.auth_enabled():
            await websocket.close(code=4401)
            return

        # snapshot iniziale: chi si connette a run in corso (o dopo un
        # reload) vede subito residui e coda log, senza aspettare eventi
        await websocket.send_json({
            "type": "snapshot",
            "residuals": parse_latest_residuals(case_dir),
            "logs": [
                {"name": lg.name, "tail": tail_lines(lg, 50)}
                for lg in sorted(case_dir.glob("log.*"))[-3:]
            ],
        })

        client = make_async_redis()
        pubsub = client.pubsub()
        await pubsub.subscribe(f"case:{case_id}:events")
        try:
            while True:
                message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                if message and message.get("data"):
                    data = message["data"]
                    await websocket.send_text(data.decode() if isinstance(data, bytes) else data)
                else:
                    # keep-alive + rilevamento disconnessione del client
                    await asyncio.sleep(0)
                    try:
                        await asyncio.wait_for(websocket.receive_text(), timeout=0.01)
                    except asyncio.TimeoutError:
                        pass
        finally:
            await pubsub.unsubscribe()
            await pubsub.close()
            await client.aclose()
    except (WebSocketDisconnect, asyncio.TimeoutError):
        pass
    except HTTPException:
        await websocket.close(code=4400)
    except (redis.RedisError, OSError):
        # Redis non raggiungibile: chiusura pulita (il client ripiega sul polling)
        await websocket.close(code=1011)
