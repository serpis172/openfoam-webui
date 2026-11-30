import asyncio
import json
import time
from datetime import datetime
from pathlib import Path

import redis
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field, ValidationError

from app.case_series import forces_csv, residuals_csv
from app.celery_app import celery_app
from app.config import settings
from app.models import CaseConfig
from app.residuals import parse_latest_residuals
from app.security import safe_join, validate_case_id

router = APIRouter(tags=["jobs"])


class RunRequest(BaseModel):
    case_id: str
    processors: int | None = Field(default=None, ge=1, le=64)


def redis_client():
    return redis.Redis.from_url(settings.redis_url)


def case_dir_or_404(case_id: str) -> Path:
    validate_case_id(case_id)
    case_dir = safe_join(settings.cases_root, case_id)

    if not case_dir.exists():
        raise HTTPException(status_code=404, detail="Caso non trovato")

    return case_dir


def load_config_or_400(case_dir: Path) -> CaseConfig:
    """Legge e valida config.json prima di accodare un job.

    config.json e' modificabile a mano dall'editor integrato, quindi puo'
    essere sintatticamente rotto o contenere valori che il worker
    rifiuterebbe solo dopo aver accodato il job (e magari pulito il caso).
    Qui il fallimento e' immediato, con il campo colpevole e il motivo.
    """
    config_file = case_dir / "config.json"
    if not config_file.exists():
        raise HTTPException(status_code=400, detail="Configurazione mancante")

    try:
        raw = json.loads(config_file.read_text())
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"config.json non e' JSON valido (riga {exc.lineno}, colonna {exc.colno}): {exc.msg}",
        ) from exc

    try:
        return CaseConfig.model_validate(raw)
    except ValidationError as exc:
        problems = []
        for error in exc.errors()[:5]:
            location = ".".join(str(part) for part in error["loc"]) or "config"
            problems.append(f"{location}: {error['msg']}")
        raise HTTPException(
            status_code=400,
            detail="Configurazione non valida: " + "; ".join(problems),
        ) from exc


def record_run(case_dir: Path, job_id: str, kind: str, processors: int | None):
    """Storico run per il caso: prima c'era solo last_job_id (un job
    singolo), niente storico. RunsTable nel frontend si aspettava una
    lista di run e riceveva invece file di log - crash garantito al
    primo log scritto. Tenuto qui, non in un DB a parte: e' coerente
    col resto (case.json e' gia' la fonte di verita' per i metadati)."""
    meta_file = case_dir / "case.json"
    if not meta_file.exists():
        return

    meta = json.loads(meta_file.read_text())
    meta["last_job_id"] = job_id
    meta["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    runs = meta.setdefault("runs", [])
    runs.append({
        "job_id": job_id,
        "kind": kind,
        "processors": processors,
        "dispatched_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    })
    meta["runs"] = runs[-50:]  # tetto per non far crescere case.json all'infinito

    meta_file.write_text(json.dumps(meta, indent=2))


# Celery ha 4 stati grezzi (PENDING/STARTED/SUCCESS/FAILURE, + REVOKED
# su cancel); il frontend vuole una granularita' piu' leggibile legata
# allo step corrente, che run_step() gia' scrive in result.info["step"].
def _map_run_status(celery_state: str, kind: str, step: str | None) -> str:
    if celery_state == "PENDING":
        return "queued"
    if celery_state == "SUCCESS":
        return "completed"
    if celery_state == "FAILURE":
        return "failed"
    if celery_state == "REVOKED":
        return "cancelled"
    if celery_state == "STARTED":
        if kind == "mesh":
            return "meshing"
        if step in ("blockMesh", "snappyHexMesh", "cartesianMesh", "changeDictionary", "surfaceFeatureExtract", "checkMesh"):
            return "meshing"
        if step == "foamToVTK":
            return "postprocessing"
        return "running"
    return "preparing"


@router.post("/run")
def run_case(payload: RunRequest):
    case_dir = case_dir_or_404(payload.case_id)
    config = load_config_or_400(case_dir)

    if payload.processors:
        config.mesh.processors = payload.processors
        (case_dir / "config.json").write_text(config.model_dump_json(indent=2))

    task = celery_app.send_task(
        "tasks.run_openfoam_case",
        args=[payload.case_id],
    )

    record_run(case_dir, task.id, "run", payload.processors)

    return {
        "job_id": task.id,
        "case_id": payload.case_id,
    }


@router.post("/mesh")
def run_mesh_only(payload: RunRequest):
    """Job leggero: solo mesh + checkMesh + preview WebGL, niente solve.
    Usato dal wizard/workspace per far vedere la mesh prima che l'utente
    si impegni in una run che può durare ore."""
    case_dir = case_dir_or_404(payload.case_id)
    config = load_config_or_400(case_dir)

    if payload.processors:
        config.mesh.processors = payload.processors
        (case_dir / "config.json").write_text(config.model_dump_json(indent=2))

    task = celery_app.send_task(
        "tasks.generate_mesh_only",
        args=[payload.case_id],
    )

    record_run(case_dir, task.id, "mesh", payload.processors)

    return {
        "job_id": task.id,
        "case_id": payload.case_id,
    }


@router.get("/{job_id}")
def job_status(job_id: str):
    result = celery_app.AsyncResult(job_id)

    info = result.info if isinstance(result.info, dict) else {"message": str(result.info)}

    return {
        "job_id": job_id,
        "state": result.state,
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

    meta = json.loads(meta_file.read_text())
    runs = []

    for entry in reversed(meta.get("runs", [])):
        result = celery_app.AsyncResult(entry["job_id"])
        info = result.info if isinstance(result.info, dict) else {}
        step = info.get("step") if isinstance(info, dict) else None

        finished_at = result.date_done.strftime("%Y-%m-%dT%H:%M:%SZ") if result.date_done else None

        # Durata calcolata qui: la tabella Run ha una colonna "Durata" che
        # restava sempre "-" perche' il backend non mandava il campo. Solo
        # per le run concluse (una run in corso non ha una durata, e
        # mostrarla come 0 sarebbe una bugia).
        duration = None
        if result.date_done and entry.get("dispatched_at"):
            try:
                started = datetime.strptime(entry["dispatched_at"], "%Y-%m-%dT%H:%M:%SZ")
                duration = max(0, int((result.date_done.replace(tzinfo=None) - started).total_seconds()))
            except ValueError:
                duration = None

        runs.append({
            "id": entry["job_id"],
            "case_id": case_id,
            "kind": entry.get("kind", "run"),
            "status": _map_run_status(result.state, entry.get("kind", "run"), step),
            "current_step": step,
            "processors": entry.get("processors"),
            "started_at": entry.get("dispatched_at"),
            "finished_at": finished_at,
            "duration": duration,
            "error": str(result.info) if result.state == "FAILURE" else None,
        })

    return {"case_id": case_id, "runs": runs}


@router.post("/{job_id}/cancel")
def cancel_job(job_id: str):
    # Non usare terminate=True: uccidere il processo del task Celery
    # lascerebbe vivo il sottoprocesso OpenFOAM/mpirun (avviato in una
    # nuova sessione dal worker), che continuerebbe a bruciare CPU senza
    # che nessuno possa piu' fermarlo. Il worker legge questo flag ogni
    # secondo e termina lui l'intero process group. revoke() senza
    # terminate serve solo a impedire l'avvio di un job ancora in coda.
    r = redis_client()
    r.setex(f"cancel:{job_id}", 86400, "1")
    celery_app.control.revoke(job_id)

    return {
        "job_id": job_id,
        "status": "cancel_requested",
    }


@router.delete("/case/{case_id}/runs/{job_id}")
def delete_run(case_id: str, job_id: str):
    """Toglie una run dallo storico del caso.

    Cancella solo la voce in `case.json`: i file della run (log, VTK, campi)
    restano sul disco e sono ancora scaricabili. Cancellare anche quelli
    vorrebbe dire decidere quali tempi sono "della run" invece che del caso,
    e con restart/`clean_start` la corrispondenza non e' piu' biunivoca.

    Una run in corso non si cancella: prima si annulla (il worker deve
    poterla fermare), poi la voce si rimuove. Senza questo controllo lo
    storico sparirebbe mentre OpenFOAM sta ancora scrivendo i file.
    """
    case_dir = case_dir_or_404(case_id)
    meta_file = case_dir / "case.json"

    if not meta_file.exists():
        raise HTTPException(status_code=404, detail="case.json mancante")

    meta = json.loads(meta_file.read_text())
    runs = meta.get("runs") or []

    entry = next((item for item in runs if item.get("job_id") == job_id), None)
    if entry is None:
        raise HTTPException(status_code=404, detail="Run non trovata nello storico del caso")

    state = celery_app.AsyncResult(job_id).state
    if state in ("STARTED", "RETRY"):
        raise HTTPException(
            status_code=409,
            detail="La run è ancora in corso: annullala prima di rimuoverla dallo storico.",
        )

    meta["runs"] = [item for item in runs if item.get("job_id") != job_id]
    if meta.get("last_job_id") == job_id:
        meta["last_job_id"] = meta["runs"][-1]["job_id"] if meta["runs"] else None

    meta_file.write_text(json.dumps(meta, indent=2))

    return {"status": "deleted", "case_id": case_id, "job_id": job_id}


@router.get("/case/{case_id}/residuals")
def case_residuals(case_id: str):
    case_dir = case_dir_or_404(case_id)
    residuals = parse_latest_residuals(case_dir)

    return {
        "case_id": case_id,
        "residuals": residuals,
    }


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
        try:
            lines = log.read_text(errors="ignore").splitlines()
        except Exception:
            lines = []

        logs.append({
            "name": log.name,
            "size": log.stat().st_size,
            "tail": lines[-100:],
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

    lines = log_path.read_text(errors="ignore").splitlines()

    return {
        "log": log_name,
        "tail": lines[-tail:],
    }


@router.get("/case/{case_id}/vtk")
def case_vtk_files(case_id: str):
    """File VTK prodotti da foamToVTK, per il viewer nativo nel browser.

    Il viewer nativo legge i file da /api/files/{case}/download/{path}:
    qui si espone solo l'elenco (path, dimensione, tempo) cosi' la UI sa
    cosa puo' aprire senza scaricare megabyte per scoprirlo. Sta nel router
    dei job, non in quello live: /api/live non ha la dependency di
    autenticazione HTTP (il WebSocket si autentica nell'handshake).
    """
    case_dir = case_dir_or_404(case_id)

    files = []
    for path in sorted(case_dir.glob("VTK/**/*.vt*")):
        if not path.is_file():
            continue
        stat = path.stat()
        files.append({
            "path": str(path.relative_to(case_dir)),
            "name": path.name,
            "size": stat.st_size,
            "modified": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(stat.st_mtime)),
        })

    return {"case_id": case_id, "files": files}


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


@router.get("/case/{case_id}/thumbnail")
def case_thumbnail(case_id: str):
    """Anteprima PNG scritta dal worker a fine run (`worker/thumbnails.py`).

    Il file e' gia' pronto su disco: l'endpoint non renderizza nulla, quindi
    una dashboard con molti casi non costa CPU. 404 con un messaggio chiaro
    quando la run non ha prodotto l'anteprima (job di sola mesh, render non
    disponibile nel container).
    """
    case_dir = case_dir_or_404(case_id)
    thumbnail = case_dir / "postProcessing/thumbnail.png"

    if not thumbnail.is_file():
        raise HTTPException(
            status_code=404,
            detail="Nessuna anteprima per questo caso: viene generata al termine di una run completa.",
        )

    return FileResponse(
        thumbnail,
        media_type="image/png",
        # L'anteprima cambia a ogni run: nessuna cache intermedia.
        headers={"Cache-Control": "no-store"},
    )


@router.get("/case/{case_id}/report")
def case_report(case_id: str):
    case_dir = case_dir_or_404(case_id)
    report_file = case_dir / "postProcessing/report.json"

    if not report_file.exists():
        return {
            "case_id": case_id,
            "report": None,
        }

    return {
        "case_id": case_id,
        "report": json.loads(report_file.read_text()),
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

    return {
        "case_id": case_id,
        "mesh_report": json.loads(report_file.read_text()),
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
                lines = log.read_text(errors="ignore").splitlines()
                payload["logs"].append({"name": log.name, "tail": lines[-20:]})

            yield f"data: {json.dumps(payload)}\n\n"
            await asyncio.sleep(2)

    return StreamingResponse(event_stream(), media_type="text/event-stream")