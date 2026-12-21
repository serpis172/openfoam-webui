"""Job run/mesh: avvio, stato, storico run, cancel."""

import json
import logging

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from app import db
from app.celery_app import celery_app
from app.config import settings
from app.errors import ApiError
from app.fsutil import case_json_lock, read_json_or_500, write_text_atomic
from app.job_progress import estimate_progress
from app.logs import tail_lines
from app.security import check_case_access, safe_join

from . import state
from .locks import case_write_lock, queued_case_reservation, release_queued_job_marker
from .state import (
    TERMINAL_RUN_STATUSES,
    _client,
    _map_run_status,
    _now_iso,
    _set_run_outcome,
    _task_state,
    bulk_task_meta,
    cancelled_jobs,
    case_dir_or_404,
    enforce_job_rate_limit,
    load_validated_config,
    lookup_job_case,
    queued_job_is_active,
)

router = APIRouter(tags=["jobs"])


class RunRequest(BaseModel):
    case_id: str
    processors: int | None = Field(default=None, ge=1, le=64)


def _dispatch(task_name: str, kind: str, payload: RunRequest, conn=None) -> dict:
    if conn is not None:
        check_case_access(conn, payload.case_id)
    case_dir = case_dir_or_404(payload.case_id)
    enforce_job_rate_limit(payload.case_id)

    with queued_case_reservation(payload.case_id) as reservation:
        load_validated_config(case_dir, payload.processors)
        task = celery_app.send_task(task_name, args=[payload.case_id])
        reservation.keep(task.id)
        state.record_run(case_dir, task.id, kind, payload.processors)

    return {"job_id": task.id, "case_id": payload.case_id}


@router.post("/run")
def run_case(payload: RunRequest, request: Request):
    return _dispatch("tasks.run_openfoam_case", "run", payload, request)


@router.post("/mesh")
def run_mesh_only(payload: RunRequest, request: Request):
    return _dispatch("tasks.generate_mesh_only", "mesh", payload, request)


@router.get("/{job_id}")
def job_status(job_id: str):
    result = celery_app.AsyncResult(job_id)
    info = result.info if isinstance(result.info, dict) else {"message": str(result.info)}
    cancelled = job_id in cancelled_jobs([job_id])

    progress = None
    started_at = None
    kind = "run"
    log_tail: list[str] = []
    step = info.get("step") if isinstance(info, dict) else None
    mapped = _map_run_status(result.state, kind, step, cancelled=cancelled)
    case_id = lookup_job_case(job_id)
    if case_id:
        case_dir = safe_join(settings.cases_root, case_id)
        meta_file = case_dir / "case.json"
        if meta_file.exists():
            meta = read_json_or_500(meta_file, "case.json")
            entry = next(
                (
                    r
                    for r in (meta.get("runs") or [])
                    if isinstance(r, dict) and r.get("job_id") == job_id
                ),
                {},
            )
            kind = entry.get("kind", "run")
            started_at = entry.get("dispatched_at")
            mapped = _map_run_status(result.state, kind, step, cancelled=cancelled)
            progress = estimate_progress(case_dir, kind, mapped, step, started_at)
            if step:
                # Coda reale del log dello step corrente: la UI la mostra
                # mentre il job gira, cosi' si vede subito che sta lavorando.
                log_tail = tail_lines(case_dir / f"log.{step}", 40)

    # Solo quando il job e' ancora in coda: se il worker non risponde la UI
    # lo dice invece di lasciare l'utente davanti a una barra ferma.
    worker_online = None
    if mapped == "queued":
        try:
            worker_online = bool(celery_app.control.ping(timeout=0.25))
        except Exception:
            worker_online = False

    return {
        "job_id": job_id,
        "state": result.state,
        # stato mappato (queued/preparing/meshing/running/completed/...): la
        # UI non deve interpretare i nomi Celery, inclusi gli stati custom
        # come RUNNING impostati da run_step.
        "status": mapped,
        "kind": kind,
        "cancelled": cancelled,
        "info": info,
        "progress": progress,
        "started_at": started_at,
        "log_tail": log_tail,
        "worker_online": worker_online,
    }


@router.get("/case/{case_id}/runs")
def list_runs(case_id: str):
    """Storico run del caso, stato live o terminale persistito."""
    case_dir = case_dir_or_404(case_id)
    meta_file = case_dir / "case.json"

    if not meta_file.exists():
        return {"case_id": case_id, "runs": []}

    meta = read_json_or_500(meta_file, "case.json")
    entries = meta.get("runs", [])
    job_ids = [e["job_id"] for e in entries]
    cancelled = cancelled_jobs(job_ids)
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
            st, info, date_done = _task_state(job_id, metas.get(job_id))
            step = info.get("step") if isinstance(info, dict) else None
            status = _map_run_status(st, kind, step, cancelled=job_id in cancelled)
            finished_at = date_done
            error = str(info) if st == "FAILURE" else None

        if status in TERMINAL_RUN_STATUSES:
            progress = 100 if status == "completed" else 0
        else:
            progress = estimate_progress(case_dir, kind, status, step, entry.get("dispatched_at"))

        runs.append(
            {
                "id": job_id,
                "case_id": case_id,
                "kind": kind,
                "status": status,
                "current_step": step,
                "progress": progress,
                "processors": entry.get("processors"),
                "started_at": entry.get("dispatched_at"),
                "finished_at": finished_at,
                "error": error,
            }
        )

    return {"case_id": case_id, "runs": runs}


@router.delete("/case/{case_id}/runs/{run_id}")
def delete_run(case_id: str, run_id: str):
    """Rimuove una run conclusa dallo storico del caso."""
    case_dir = case_dir_or_404(case_id)
    meta_file = case_dir / "case.json"
    if not meta_file.exists():
        raise ApiError(404, "case.json.missing", "case.json mancante")

    with case_write_lock(case_id):
        with case_json_lock(case_dir):
            meta = read_json_or_500(meta_file, "case.json")
            runs = meta.get("runs", [])
            entry = next((r for r in runs if r.get("job_id") == run_id), None)
            if entry is None:
                raise ApiError(404, "run.not_found", "Run non trovata")

            persisted = entry.get("status") in TERMINAL_RUN_STATUSES
            if not persisted:
                st, _, _ = _task_state(run_id, bulk_task_meta([run_id]).get(run_id))
                if st in ("STARTED", "RUNNING", "RETRY"):
                    raise ApiError(
                        409, "run.running", "Run ancora in corso: annullala prima di eliminarla"
                    )
                if st == "PENDING" and queued_job_is_active(run_id):
                    raise ApiError(
                        409, "run.running", "Run ancora in corso: annullala prima di eliminarla"
                    )

            meta["runs"] = [r for r in runs if r.get("job_id") != run_id]
            remaining = [r["job_id"] for r in meta["runs"]]
            meta["last_job_id"] = remaining[-1] if remaining else None
            meta["updated_at"] = _now_iso()
            write_text_atomic(meta_file, json.dumps(meta, indent=2))

    db.upsert_case(case_id, meta, case_dir)
    state.remove_job_case(run_id)
    try:
        from app.routers import cases as cases_router

        cases_router.invalidate_case_meta_cache(case_dir)
    except Exception:
        pass
    return {"status": "deleted", "case_id": case_id, "run_id": run_id}


@router.post("/{job_id}/cancel")
def cancel_job(job_id: str):
    r = _client()
    r.setex(f"cancel:{job_id}", 86400, "1")
    celery_app.control.revoke(job_id)
    released_case = release_queued_job_marker(job_id)
    if released_case:
        try:
            _set_run_outcome(
                settings.cases_root / released_case,
                job_id,
                "cancelled",
                "Job annullato prima dell'avvio",
            )
        except Exception:
            logging.warning("Storico non aggiornato per il job annullato %s", job_id)

    return {"job_id": job_id, "status": "cancel_requested"}
