"""Riconciliazione dello storico run all'avvio (split di state.py)."""

import json
from pathlib import Path

import redis

from app import db
from app.config import settings
from app.fsutil import case_json_lock, write_text_atomic

from .state import (
    TERMINAL_RUN_STATUSES,
    _client,
    _iso_date_done,
    _map_run_status,
    _now_iso,
    bulk_task_meta,
    cancelled_jobs,
    case_is_busy,
)


def reconcile_run_history(now: str | None = None) -> list[dict]:
    """Riconcilia all'avvio le run senza esito persistito."""
    if not settings.cases_root.exists():
        return []
    try:
        _client().ping()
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
        db.upsert_case(meta_file.parent.name, meta, meta_file.parent)
        try:
            from app.routers import cases as cases_router

            cases_router.invalidate_case_meta_cache(meta_file.parent)
            cases_router.index_case_metadata(meta_file.parent.name, meta)
        except Exception:
            pass

    return reconciled
