import asyncio
import hmac
import json
import logging
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

import redis
import redis.asyncio as aioredis
from fastapi import APIRouter, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, PlainTextResponse, Response
from pydantic import BaseModel, Field, ValidationError

from app import sessions
from app.case_series import AXIS_INDEX, force_coefficients, forces_csv, residuals_csv
from app.celery_app import celery_app
from app.config import settings
from app.fsutil import case_json_lock, read_json_or_500, write_text_atomic
from app.logs import tail_lines
from app.models import CaseConfig
from app.residuals import parse_latest_residuals
from app.security import check_case_access, safe_join, validate_case_id

router = APIRouter(tags=["jobs"])


class RunRequest(BaseModel):
    case_id: str
    processors: int | None = Field(default=None, ge=1, le=64)


# Un solo client (e pool) per processo: prima ogni chiamata creava un nuovo
# Redis con una nuova connessione. I test continuano a sostituire questa
# funzione con fakeredis.
_redis_clients: dict[str, redis.Redis] = {}
_redis_clients_lock = threading.Lock()


def redis_client():
    url = settings.redis_url
    with _redis_clients_lock:
        client = _redis_clients.get(url)
        if client is None:
            client = redis.Redis.from_url(url)
            _redis_clients[url] = client
        return client


def make_async_redis():
    return aioredis.Redis.from_url(settings.redis_url)


LOCK_PREFIX = "lock:case:"  # stessa chiave di worker/case_lock.py
# Marcatore scritto dal worker quando run_step ferma il process group su
# richiesta di cancel (vedi worker/tasks.py): il task chiude comunque in
# FAILURE, questo dice alla UI che l'errore e' un annullamento volontario.
CANCELLED_PREFIX = "cancelled:"
# TTL del marcatore lasciato su lock:case:<id> mentre il job e' in coda. Non
# e' il TTL del job: e' solo una scadenza di sicurezza se l'API muore tra
# send_task e la presa in carico del worker (o se il task va perso). Un'ora
# copre code lunghe; cancel e avvio del worker lo rimuovono prima.
QUEUED_JOB_LOCK_TTL_SECONDS = 3600
QUEUED_JOB_CASE_PREFIX = "queued-job:case:"
QUEUED_JOB_ID_PREFIX = "queued-job:id:"
# Hash Redis job_id -> case_id: evita di scandire tutti i case.json per le
# rotte con {job_id} di un utente non admin. Se manca (flush Redis, storico
# vecchio) security.find_case_for_job ripiega sulla scansione e lo ripopola.
JOB_CASE_INDEX_KEY = "job:case-index"
TERMINAL_RUN_STATUSES = {"completed", "failed", "cancelled"}


def index_job_case(job_id: str, case_id: str) -> None:
    if not job_id or not case_id:
        return
    try:
        redis_client().hset(JOB_CASE_INDEX_KEY, job_id, case_id)
    except (redis.RedisError, OSError):
        pass


def remove_job_case(job_id: str) -> None:
    try:
        redis_client().hdel(JOB_CASE_INDEX_KEY, job_id)
    except (redis.RedisError, OSError):
        pass


def lookup_job_case(job_id: str) -> str | None:
    try:
        raw = redis_client().hget(JOB_CASE_INDEX_KEY, job_id)
    except (redis.RedisError, OSError):
        return None
    if not raw:
        return None
    return raw.decode() if isinstance(raw, bytes) else str(raw)


def case_is_busy(case_id: str) -> bool:
    """True se il caso ha il lock Redis (job in corso o scrittura API).

    Con Redis irraggiungibile risponde False, come ``ensure_case_free``:
    senza Redis il worker non puo' comunque ricevere ordini.
    """
    try:
        return bool(redis_client().exists(f"{LOCK_PREFIX}{case_id}"))
    except redis.RedisError:
        return False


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


class _QueuedJobReservation:
    """Prenotazione del caso per un job accodato (worker non ancora partito).

    Il marcatore e' la stessa chiave ``lock:case:<id>`` usata dal worker e
    dalle scritture API, quindi secondo job, scritture, delete e cleanup lo
    vedono come caso occupato. ``keep(job_id)`` registra anche il legame
    job -> caso, cosi' ``cancel_job`` puo' rilasciare il marcatore solo per
    il job che lo possiede.
    """

    def __init__(self, client, lock_key: str, case_id: str):
        self._client = client
        self._lock_key = lock_key
        self._case_id = case_id
        self.kept = False

    def keep(self, job_id: str) -> None:
        self.kept = True
        try:
            self._client.set(
                f"{QUEUED_JOB_CASE_PREFIX}{self._case_id}",
                job_id,
                ex=QUEUED_JOB_LOCK_TTL_SECONDS,
            )
            self._client.set(
                f"{QUEUED_JOB_ID_PREFIX}{job_id}",
                self._case_id,
                ex=QUEUED_JOB_LOCK_TTL_SECONDS,
            )
        except redis.RedisError:
            pass

    def release(self) -> None:
        try:
            # confronto atomico: se il worker ha gia' sostituito "queued"
            # col proprio token, questo script non tocca il lock.
            self._client.eval(_RELEASE_LOCK_SCRIPT, 1, self._lock_key, "queued")
            self._client.delete(f"{QUEUED_JOB_CASE_PREFIX}{self._case_id}")
        except redis.RedisError:
            pass


class _NoopQueuedReservation:
    kept = True

    def keep(self, job_id: str) -> None:
        pass

    def release(self) -> None:
        pass


@contextmanager
def queued_case_reservation(case_id: str):
    """Prenota il caso per tutta la permanenza del job in coda.

    Se il blocco (validazione config, send_task) fallisce prima che il task
    esista, il marcatore viene rilasciato dal context manager. Dopo
    ``keep(job_id)`` il marcatore resta invece apposta: il worker lo
    sostituira' col proprio token quando parte.
    """
    client = redis_client()
    lock_key = f"{LOCK_PREFIX}{case_id}"
    try:
        acquired = client.set(
            lock_key, "queued", nx=True, ex=QUEUED_JOB_LOCK_TTL_SECONDS
        )
    except redis.RedisError:
        # Senza Redis il worker non riceve ordini: stesso fallback dello
        # case_write_lock, si prosegue senza prenotazione.
        yield _NoopQueuedReservation()
        return

    if not acquired:
        raise HTTPException(status_code=409, detail="Simulazione già in corso su questo caso")

    reservation = _QueuedJobReservation(client, lock_key, case_id)
    try:
        yield reservation
    except BaseException:
        if not reservation.kept:
            reservation.release()
        raise


def release_queued_job_marker(job_id: str) -> str | None:
    """Rilascia il marcatore "queued" solo se appartiene a ``job_id``.

    Usato da cancel: un job ancora in coda non verra' mai eseguito (revoke),
    quindi il caso deve tornare subito libero. Se il worker l'ha gia' preso
    in carico il valore non e' piu' "queued" e lo script non cancella nulla.
    Restituisce il case_id solo se il marcatore in coda e' stato rilasciato.
    """
    try:
        client = redis_client()
        raw_case = client.get(f"{QUEUED_JOB_ID_PREFIX}{job_id}")
        if not raw_case:
            return None
        case_id = raw_case.decode() if isinstance(raw_case, bytes) else str(raw_case)
        owner = client.get(f"{QUEUED_JOB_CASE_PREFIX}{case_id}")
        owner = owner.decode() if isinstance(owner, bytes) else owner
        released = False
        if owner == job_id:
            released = bool(
                client.eval(_RELEASE_LOCK_SCRIPT, 1, f"{LOCK_PREFIX}{case_id}", "queued")
            )
            client.delete(f"{QUEUED_JOB_CASE_PREFIX}{case_id}")
        client.delete(f"{QUEUED_JOB_ID_PREFIX}{job_id}")
        return case_id if released else None
    except redis.RedisError:
        return None


def bulk_task_meta(job_ids: list[str]) -> dict[str, dict]:
    """Stato Celery di piu' job con UNA pipeline Redis.

    Celery salva ogni stato in ``celery-task-meta-<job_id>`` (JSON con
    ``status`` e ``result``). Leggerli tutti in una pipeline evita un round
    trip per run; se Redis non risponde (o la chiave manca) il chiamante
    ricade su ``AsyncResult``.
    """
    if not job_ids:
        return {}
    try:
        backend = celery_app.backend
        prefix = backend.task_keyprefix
        if isinstance(prefix, bytes):
            prefix = prefix.decode()
        client = redis_client()
        pipe = client.pipeline()
        for job_id in job_ids:
            pipe.get(f"{prefix}{job_id}")
        raw_values = pipe.execute()
    except (redis.RedisError, AttributeError, OSError):
        return {}

    metas: dict[str, dict] = {}
    for job_id, raw in zip(job_ids, raw_values):
        if not raw:
            continue
        try:
            meta = json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            continue
        if isinstance(meta, dict):
            metas[job_id] = meta
    return metas


def _iso_date_done(value) -> str | None:
    """Celery scrive date_done come "2026-12-13 10:00:00.123456" (UTC):
    qui torna nel formato ISO usato dal resto delle API."""
    if not value:
        return None
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            return value
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        return value.strftime("%Y-%m-%dT%H:%M:%SZ")
    except AttributeError:
        return str(value)


def _task_state(job_id: str, meta: dict | None) -> tuple[str, dict, str | None]:
    """``(state, info, finished_at)`` da una entry di meta o, se manca, da
    AsyncResult (comportamento precedente)."""
    if meta is None:
        result = celery_app.AsyncResult(job_id)
        info = result.info if isinstance(result.info, dict) else {}
        return result.state, info, _iso_date_done(result.date_done)

    state = meta.get("status") or "PENDING"
    raw = meta.get("result")
    return state, raw if isinstance(raw, dict) else {}, _iso_date_done(meta.get("date_done"))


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


def _now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _set_run_outcome(
    case_dir: Path,
    job_id: str,
    status: str,
    error: str | None = None,
    finished_at: str | None = None,
) -> bool:
    """Aggiorna una voce dello storico con lo stato terminale persistito."""
    meta_file = case_dir / "case.json"
    if not meta_file.exists():
        return False
    with case_json_lock(case_dir):
        meta = read_json_or_500(meta_file, "case.json")
        runs = meta.get("runs")
        if not isinstance(runs, list):
            return False
        for entry in runs:
            if isinstance(entry, dict) and entry.get("job_id") == job_id:
                entry["status"] = status
                entry["finished_at"] = finished_at or _now_iso()
                entry["error"] = error if status != "completed" else None
                write_text_atomic(meta_file, json.dumps(meta, indent=2))
                return True
        return False


def record_run(case_dir: Path, job_id: str, kind: str, processors: int | None):
    """Storico run per il caso: prima c'era solo last_job_id (un job
    singolo), niente storico. RunsTable nel frontend si aspettava una
    lista di run e riceveva invece file di log - crash garantito al
    primo log scritto. Tenuto qui, non in un DB a parte: e' coerente
    col resto (case.json e' gia' la fonte di verita' per i metadati)."""
    meta_file = case_dir / "case.json"
    if not meta_file.exists():
        return

    with case_json_lock(case_dir):
        meta = read_json_or_500(meta_file, "case.json")
        meta["last_job_id"] = job_id

        runs = meta.setdefault("runs", [])
        runs.append({
            "job_id": job_id,
            "kind": kind,
            "processors": processors,
            "dispatched_at": _now_iso(),
        })
        meta["runs"] = runs[-50:]  # tetto per non far crescere case.json all'infinito

        write_text_atomic(meta_file, json.dumps(meta, indent=2))
    index_job_case(job_id, case_dir.name)
    # aggiorna anche l'indice dei metadati del caso (P1-2)
    try:
        from app.routers import cases as cases_router

        cases_router.index_case_metadata(case_dir.name, meta)
        cases_router.invalidate_case_meta_cache(case_dir)
    except Exception:
        pass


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


def _dispatch(task_name: str, kind: str, payload: RunRequest, conn=None) -> dict:
    if conn is not None:
        check_case_access(conn, payload.case_id)
    case_dir = case_dir_or_404(payload.case_id)
    enforce_job_rate_limit(payload.case_id)

    # Aspettare la presa in carico del worker senza prenotare il caso lascia
    # una finestra in cui il job e' in coda ma il caso appare libero. La
    # prenotazione usa la stessa chiave lock:case:<id>, quindi e' vista da
    # ensure_case_free, case_write_lock, case_is_busy e dalla delete.
    with queued_case_reservation(payload.case_id) as reservation:
        load_validated_config(case_dir, payload.processors)
        task = celery_app.send_task(task_name, args=[payload.case_id])
        # Da qui il task esiste: il marcatore non va piu' tolto anche se
        # record_run fallisce, altrimenti il worker potrebbe partire mentre
        # il caso e' gia' di nuovo libero.
        reservation.keep(task.id)
        record_run(case_dir, task.id, kind, payload.processors)

    return {"job_id": task.id, "case_id": payload.case_id}


@router.post("/run")
def run_case(payload: RunRequest, request: Request):
    return _dispatch("tasks.run_openfoam_case", "run", payload, request)


@router.post("/mesh")
def run_mesh_only(payload: RunRequest, request: Request):
    """Job leggero: solo mesh + checkMesh + preview WebGL, niente solve.
    Usato dal wizard/workspace per far vedere la mesh prima che l'utente
    si impegni in una run che può durare ore."""
    return _dispatch("tasks.generate_mesh_only", "mesh", payload, request)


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
    """Storico run del caso, stato live o terminale persistito.

    Una run conclusa ha status/finished_at/error in case.json: dopo la
    scadenza del result backend Celery (o con Redis giu') continua a
    mostrare l'esito reale invece di tornare "queued".
    """
    case_dir = case_dir_or_404(case_id)
    meta_file = case_dir / "case.json"

    if not meta_file.exists():
        return {"case_id": case_id, "runs": []}

    meta = read_json_or_500(meta_file, "case.json")
    entries = meta.get("runs", [])
    job_ids = [e["job_id"] for e in entries]
    cancelled = cancelled_jobs(job_ids)
    # Una sola pipeline Redis per tutti gli stati: prima ogni run faceva una
    # GET separata (fino a 50 round trip per un singolo refresh della
    # dashboard). Le voci senza meta (o con Redis giu') ricadono su
    # AsyncResult, che resta il percorso di riferimento.
    metas = bulk_task_meta(job_ids)

    runs = []
    for entry in reversed(entries):
        job_id = entry["job_id"]
        kind = entry.get("kind", "run")
        persisted_status = entry.get("status")

        if persisted_status in TERMINAL_RUN_STATUSES:
            status = persisted_status
            step = None
            finished_at = entry.get("finished_at")
            error = entry.get("error") if status != "completed" else None
        else:
            state, info, date_done = _task_state(job_id, metas.get(job_id))
            step = info.get("step") if isinstance(info, dict) else None
            status = _map_run_status(
                state, kind, step, cancelled=job_id in cancelled,
            )
            finished_at = date_done
            error = str(info) if state == "FAILURE" else None

        runs.append({
            "id": job_id,
            "case_id": case_id,
            "kind": kind,
            "status": status,
            "current_step": step,
            "processors": entry.get("processors"),
            "started_at": entry.get("dispatched_at"),
            "finished_at": finished_at,
            "error": error,
        })

    return {"case_id": case_id, "runs": runs}


def queued_job_is_active(job_id: str) -> bool:
    """True se il job possiede ancora il marcatore "queued" sul caso."""
    try:
        client = redis_client()
        raw_case = client.get(f"{QUEUED_JOB_ID_PREFIX}{job_id}")
        if not raw_case:
            return False
        case_id = raw_case.decode() if isinstance(raw_case, bytes) else str(raw_case)
        owner = client.get(f"{QUEUED_JOB_CASE_PREFIX}{case_id}")
        owner = owner.decode() if isinstance(owner, bytes) else owner
        if owner != job_id:
            return False
        return client.get(f"{LOCK_PREFIX}{case_id}") in (b"queued", "queued")
    except (redis.RedisError, OSError):
        return False


@router.delete("/case/{case_id}/runs/{run_id}")
def delete_run(case_id: str, run_id: str):
    """Rimuove una run dallo storico del caso.

    Le run non hanno una cartella propria: i file sono condivisi nel caso
    (log.*, VTK/, processor*). Quindi si elimina solo la voce in case.json
    e si aggiorna last_job_id. Una run in corso o in coda non si tocca;
    una run conclusa con esito persistito si elimina anche se il result
    backend Celery e' scaduto (stato PENDING stantio).
    """
    case_dir = case_dir_or_404(case_id)
    meta_file = case_dir / "case.json"
    if not meta_file.exists():
        raise HTTPException(status_code=404, detail="case.json mancante")

    with case_write_lock(case_id):
        with case_json_lock(case_dir):
            meta = read_json_or_500(meta_file, "case.json")
            runs = meta.get("runs", [])
            entry = next((r for r in runs if r.get("job_id") == run_id), None)
            if entry is None:
                raise HTTPException(status_code=404, detail="Run non trovata")

            persisted = entry.get("status") in TERMINAL_RUN_STATUSES
            if not persisted:
                state, _, _ = _task_state(run_id, bulk_task_meta([run_id]).get(run_id))
                if state in ("STARTED", "RUNNING", "RETRY"):
                    raise HTTPException(
                        status_code=409, detail="Run ancora in corso: annullala prima di eliminarla"
                    )
                if state == "PENDING" and queued_job_is_active(run_id):
                    raise HTTPException(
                        status_code=409, detail="Run ancora in corso: annullala prima di eliminarla"
                    )

            meta["runs"] = [r for r in runs if r.get("job_id") != run_id]
            remaining = [r["job_id"] for r in meta["runs"]]
            meta["last_job_id"] = remaining[-1] if remaining else None
            meta["updated_at"] = _now_iso()
            write_text_atomic(meta_file, json.dumps(meta, indent=2))

    remove_job_case(run_id)
    try:
        from app.routers import cases as cases_router

        cases_router.invalidate_case_meta_cache(case_dir)
    except Exception:
        pass
    return {"status": "deleted", "case_id": case_id, "run_id": run_id}


def reconcile_run_history(now: str | None = None) -> list[dict]:
    """Riconcilia all'avvio le run senza esito persistito.

    - Run con meta Celery terminale (SUCCESS/FAILURE/REVOKED): copia
      l'esito in case.json cosi' sopravvive alla scadenza del result backend.
    - Run senza meta e senza lock sul caso (task scaduto o perso): segna
      failed con una spiegazione, invece di restare "queued" per sempre.
    - Run ancora in coda/in corso (lock presente o meta attivo): non tocca.

    Se Redis non risponde non fa nulla: senza Redis non si distingue un job
    attivo da uno perso.
    """
    if not settings.cases_root.exists():
        return []
    try:
        redis_client().ping()
    except (redis.RedisError, OSError):
        return []

    stamp = now or _now_iso()
    pending: list[tuple[Path, Path, dict, dict]] = []
    job_ids: list[str] = []

    for case_dir in settings.cases_root.iterdir():
        if not case_dir.is_dir():
            continue
        meta_file = case_dir / "case.json"
        if not meta_file.exists():
            continue
        try:
            meta = json.loads(meta_file.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(meta, dict) or not isinstance(meta.get("runs"), list):
            continue
        for entry in meta["runs"]:
            if not isinstance(entry, dict):
                continue
            if entry.get("status") in TERMINAL_RUN_STATUSES:
                continue
            job_id = entry.get("job_id")
            if not isinstance(job_id, str) or not job_id:
                continue
            pending.append((case_dir, meta_file, meta, entry))
            job_ids.append(job_id)

    if not pending:
        return []

    metas = bulk_task_meta(job_ids)
    cancelled = cancelled_jobs(job_ids)
    busy_cache: dict[str, bool] = {}
    changed_files: dict[Path, dict] = {}
    reconciled: list[dict] = []

    for case_dir, meta_file, meta, entry in pending:
        job_id = entry["job_id"]
        meta_data = metas.get(job_id)
        status = None
        error = None
        finished_at = stamp

        if meta_data is not None:
            state = meta_data.get("status") or "PENDING"
            if state not in ("SUCCESS", "FAILURE", "REVOKED"):
                continue
            raw = meta_data.get("result")
            step = raw.get("step") if isinstance(raw, dict) else None
            status = _map_run_status(
                state,
                entry.get("kind", "run"),
                step,
                cancelled=job_id in cancelled,
            )
            finished_at = _iso_date_done(meta_data.get("date_done")) or stamp
            if status != "completed":
                error = str(raw) if raw is not None else f"Run {status}"
        else:
            busy = busy_cache.get(case_dir.name)
            if busy is None:
                busy = case_is_busy(case_dir.name)
                busy_cache[case_dir.name] = busy
            if busy:
                continue
            status = "failed"
            error = "Esito del job non disponibile: task scaduto o perso"

        entry["status"] = status
        entry["finished_at"] = finished_at
        entry["error"] = error if status != "completed" else None
        changed_files[meta_file] = meta
        reconciled.append({"case_id": case_dir.name, "job_id": job_id, "status": status})

    for meta_file, meta in changed_files.items():
        with case_json_lock(meta_file.parent):
            write_text_atomic(meta_file, json.dumps(meta, indent=2))
        try:
            from app.routers import cases as cases_router

            cases_router.invalidate_case_meta_cache(meta_file.parent)
            cases_router.index_case_metadata(meta_file.parent.name, meta)
        except Exception:
            pass

    return reconciled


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
    released_case = release_queued_job_marker(job_id)
    if released_case:
        # Il task revocato in coda non verra' eseguito: il worker non
        # scrivera' l'esito, quindi lo storico va aggiornato qui.
        try:
            _set_run_outcome(
                settings.cases_root / released_case,
                job_id,
                "cancelled",
                "Job annullato prima dell'avvio",
            )
        except HTTPException:
            logging.warning("Storico non aggiornato per il job annullato %s", job_id)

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
def case_logs(case_id: str, tail: int = 100):
    case_dir = case_dir_or_404(case_id)
    limit = max(1, min(tail, 2000))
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
            "tail": tail_lines(log, limit),
        })

    return {
        "case_id": case_id,
        "logs": logs,
    }


@router.get("/case/{case_id}/log/{log_name}")
def case_log_content(
    case_id: str,
    log_name: str,
    tail: int = 200,
    q: str | None = None,
    matching: int = 5000,
):
    """Coda del log. Con ``q`` restituisce solo le righe che contengono la
    stringa (case-insensitive), cercando nella coda del file e non
    rileggendo GB di output: i log del solver possono essere enormi."""
    case_dir = case_dir_or_404(case_id)
    log_path = safe_join(case_dir, log_name)

    if not log_path.exists() or not log_path.is_file():
        raise HTTPException(status_code=404, detail="Log non trovato")

    limit = max(1, min(tail, 5000))

    if not q:
        return {
            "log": log_name,
            "size": log_path.stat().st_size,
            "tail": tail_lines(log_path, limit),
            "query": None,
            "matches": None,
        }

    needle = q.lower()
    scan = max(1, min(matching, 50_000))
    lines = tail_lines(log_path, scan)
    found = [line for line in lines if needle in line.lower()]

    return {
        "log": log_name,
        "size": log_path.stat().st_size,
        "tail": found[-limit:],
        "query": q,
        "matches": len(found),
        "scanned": len(lines),
    }


@router.get("/case/{case_id}/log/{log_name}/download")
def case_log_download(case_id: str, log_name: str):
    """Scarica il log intero: il viewer mostra solo la coda, ma un errore
    va spesso cercato in mezzo al file."""
    case_dir = case_dir_or_404(case_id)
    log_path = safe_join(case_dir, log_name)

    if not log_path.exists() or not log_path.is_file():
        raise HTTPException(status_code=404, detail="Log non trovato")

    return FileResponse(
        log_path,
        media_type="text/plain; charset=utf-8",
        filename=log_name,
        headers={"Cache-Control": "no-store"},
    )


@router.get("/case/{case_id}/forces")
def case_forces(
    case_id: str,
    velocity: float | None = None,
    area: float = 1.0,
    rho: float | None = None,
    chord: float = 1.0,
    drag_axis: str = "x",
    lift_axis: str = "z",
    moment_axis: str = "y",
):
    """Cd/Cl/Cm nel tempo, centro di pressione e controllo di bilanciamento.

    I valori di riferimento (velocita', densita', origine del momento)
    arrivano dalla funzione `forces` del caso; la UI puo' sovrascriverli.
    Con forza nulla il centro di pressione non esiste e il campo e' null.
    """
    case_dir = case_dir_or_404(case_id)

    for axis in (drag_axis, lift_axis, moment_axis):
        if axis not in AXIS_INDEX:
            raise HTTPException(
                status_code=422,
                detail=f"Asse non valido: {axis!r} (ammessi: x, y, z)",
            )

    if area <= 0 or chord <= 0:
        raise HTTPException(
            status_code=422,
            detail="area e chord devono essere maggiori di zero",
        )

    physics: dict = {}
    function_objects: list = []
    config_file = case_dir / "config.json"
    if config_file.is_file():
        try:
            config = json.loads(config_file.read_text())
            physics = config.get("physics") or {}
            function_objects = config.get("function_objects") or []
        except (OSError, json.JSONDecodeError):
            pass

    forces = next(
        (fo for fo in function_objects if isinstance(fo, dict) and fo.get("type") == "forces"),
        {},
    )
    origin = forces.get("origin") or [0.0, 0.0, 0.0]

    if velocity is None:
        # velocita' di riferimento = modulo della velocita' del caso: e' la
        # stessa grandezza che l'utente vede nei parametri fisici.
        vector = physics.get("velocity") or [0.0, 0.0, 0.0]
        velocity = sum(component * component for component in vector[:3]) ** 0.5 or 1.0

    if rho is None:
        rho = float(forces.get("rho") or physics.get("rho") or 1.225)

    result = force_coefficients(
        case_dir,
        velocity=float(velocity),
        area=float(area),
        rho=float(rho),
        chord=float(chord),
        origin=(float(origin[0]), float(origin[1]), float(origin[2])),
        drag_axis=drag_axis,
        lift_axis=lift_axis,
        moment_axis=moment_axis,
    )

    return {"case_id": case_id, **result}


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


@router.get("/case/{case_id}/compare")
def compare_runs(case_id: str, run_a: str = Query(...), run_b: str = Query(...)):
    """Confronto tra due run archiviate: residui e forze di ciascuna.

    Il worker salva a fine run ``postProcessing/runs/<job_id>.json`` con i
    residui e il testo di ``forces.dat`` (vedi worker/tasks.py). Qui si
    leggono i due archivi e si restituiscono serie pronte per il grafico.
    """
    from app.case_series import parse_forces_text

    case_dir = case_dir_or_404(case_id)
    meta_file = case_dir / "case.json"
    meta = read_json_or_500(meta_file, "case.json") if meta_file.exists() else {}
    known = {entry.get("job_id"): entry for entry in meta.get("runs", [])}

    def load(job_id: str, label: str) -> dict:
        entry = known.get(job_id)
        if entry is None:
            raise HTTPException(status_code=404, detail=f"Run {label} non trovata in questo caso")
        path = case_dir / "postProcessing" / "runs" / f"{job_id}.json"
        if not path.is_file():
            raise HTTPException(
                status_code=404,
                detail=f"Risultati archiviati per la run {label} non disponibili (run precedente all'aggiornamento o non ancora conclusa)",
            )
        try:
            data = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError) as exc:
            raise HTTPException(status_code=500, detail=f"Archivio run {label} non leggibile: {exc}")
        residuals = data.get("residuals") if isinstance(data.get("residuals"), dict) else {}
        forces = parse_forces_text(data.get("forces_text", "") or "")
        return {
            "job_id": job_id,
            "kind": entry.get("kind", "run"),
            "dispatched_at": entry.get("dispatched_at"),
            "residuals": residuals,
            "forces": forces,
        }

    return {
        "case_id": case_id,
        "run_a": load(run_a, "A"),
        "run_b": load(run_b, "B"),
    }


@router.get("/case/{case_id}/report/export")
def export_case_report(case_id: str):
    """Report PDF del caso: mesh, boundary condition, residui e Cd/Cl/Cm."""
    from app.case_series import force_coefficients
    from app.report_pdf import build_case_report_pdf
    from app.residuals import parse_latest_residuals

    case_dir = case_dir_or_404(case_id)

    meta_file = case_dir / "case.json"
    meta = read_json_or_500(meta_file, "case.json") if meta_file.exists() else {"id": case_id}
    config: dict = {}
    config_file = case_dir / "config.json"
    if config_file.is_file():
        try:
            config = json.loads(config_file.read_text())
        except (OSError, json.JSONDecodeError):
            config = {}

    def read_optional(name: str):
        path = case_dir / "postProcessing" / name
        if not path.is_file():
            return None
        try:
            data = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError):
            return None
        return data if isinstance(data, dict) else None

    physics = config.get("physics") or {}
    vector = physics.get("velocity") or [0.0, 0.0, 0.0]
    velocity = sum(float(c) * float(c) for c in vector[:3]) ** 0.5 or 1.0
    forces_list = config.get("function_objects") or []
    forces_fo = next(
        (fo for fo in forces_list if isinstance(fo, dict) and fo.get("type") == "forces"), {}
    )
    origin = forces_fo.get("origin") or [0.0, 0.0, 0.0]
    rho = float(forces_fo.get("rho") or physics.get("rho") or 1.225)
    try:
        forces = force_coefficients(
            case_dir, velocity=velocity, area=1.0, rho=rho, chord=1.0,
            origin=(float(origin[0]), float(origin[1]), float(origin[2])),
        )
    except Exception:
        forces = None

    try:
        residuals = parse_latest_residuals(case_dir)
    except Exception:
        residuals = None

    pdf = build_case_report_pdf(
        case_id=case_id,
        meta=meta,
        config=config,
        mesh_report=read_optional("mesh_report.json"),
        run_report=read_optional("report.json"),
        forces=forces,
        residuals=residuals,
    )
    return Response(
        pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{case_id}-report.pdf"',
            "Cache-Control": "no-store",
        },
    )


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
        session_record = sessions.get_session(websocket.cookies.get(sessions.SESSION_COOKIE))
        if session_record is not None:
            from app import security as security_mod
            try:
                identity = security_mod._session_identity(
                    session_record["username"], session_record.get("auth_version", 0)
                )
            except HTTPException:
                await websocket.close(code=4401)
                return
        elif settings.api_key:
            first = await asyncio.wait_for(websocket.receive_json(), timeout=5)
            key = str(first.get("api_key", "")) if isinstance(first, dict) else ""
            if not hmac.compare_digest(key, settings.api_key):
                await websocket.close(code=4401)
                return
            identity = {"username": "api-key", "role": "admin", "source": "api_key"}
        elif sessions.auth_enabled():
            await websocket.close(code=4401)
            return
        else:
            identity = {"username": "anonymous", "role": "admin", "source": "anonymous"}

        websocket.state.identity = identity
        check_case_access(websocket, case_id)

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
