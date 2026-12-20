"""Stato condiviso dei job: Redis, lock, storico run, riconciliazione.

Estratto dallo split di ``routers/jobs.py`` (Fase A del 16° ciclo). Le
funzioni che usano Redis passano da ``_client()``, che legge
``app.routers.jobs.redis_client``: i test (e il resto del codice) possono
continuare a sostituire ``jobs.redis_client`` con fakeredis.
"""

import json
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import redis
import redis.asyncio as aioredis
from pydantic import ValidationError

from app import db
from app.celery_app import celery_app as celery_app
from app.config import settings as settings
from app.errors import ApiError
from app.fsutil import case_json_lock, read_json_or_500, write_text_atomic
from app.models import CaseConfig
from app.security import safe_join, validate_case_id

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


def _client():
    """Risolve ``jobs.redis_client`` a runtime (monkeypatch nei test)."""
    from app.routers import jobs as pkg

    return pkg.redis_client()


def make_async_redis():
    return aioredis.Redis.from_url(settings.redis_url)


LOCK_PREFIX = "lock:case:"  # stessa chiave di worker/case_lock.py
# Marcatore scritto dal worker quando run_step ferma il process group su
# richiesta di cancel: il task chiude comunque in FAILURE, questo dice alla
# UI che l'errore e' un annullamento volontario.
CANCELLED_PREFIX = "cancelled:"
# TTL del marcatore lasciato su lock:case:<id> mentre il job e' in coda.
QUEUED_JOB_LOCK_TTL_SECONDS = 3600
QUEUED_JOB_CASE_PREFIX = "queued-job:case:"
QUEUED_JOB_ID_PREFIX = "queued-job:id:"
# Hash Redis job_id -> case_id: evita di scandire tutti i case.json.
JOB_CASE_INDEX_KEY = "job:case-index"
TERMINAL_RUN_STATUSES = {"completed", "failed", "cancelled"}


def index_job_case(job_id: str, case_id: str) -> None:
    if not job_id or not case_id:
        return
    try:
        _client().hset(JOB_CASE_INDEX_KEY, job_id, case_id)
    except (redis.RedisError, OSError):
        pass
    db.index_job(job_id, case_id)


def remove_job_case(job_id: str) -> None:
    try:
        _client().hdel(JOB_CASE_INDEX_KEY, job_id)
    except (redis.RedisError, OSError):
        pass
    db.remove_job(job_id)


def lookup_job_case(job_id: str) -> str | None:
    try:
        raw = _client().hget(JOB_CASE_INDEX_KEY, job_id)
    except (redis.RedisError, OSError):
        raw = None
    if raw:
        return raw.decode() if isinstance(raw, bytes) else str(raw)
    return None


def case_is_busy(case_id: str) -> bool:
    """True se il caso ha il lock Redis (job in corso o scrittura API)."""
    try:
        return bool(_client().exists(f"{LOCK_PREFIX}{case_id}"))
    except redis.RedisError:
        return False


def ensure_case_free(case_id: str) -> None:
    """409 immediato se il caso ha gia' un job."""
    try:
        busy = _client().exists(f"{LOCK_PREFIX}{case_id}")
    except redis.RedisError:
        return
    if busy:
        raise ApiError(409, "case.busy", "Simulazione già in corso su questo caso")


def bulk_task_meta(job_ids: list[str]) -> dict[str, dict]:
    """Stato Celery di piu' job con UNA pipeline Redis."""
    if not job_ids:
        return {}
    try:
        backend = celery_app.backend
        prefix = backend.task_keyprefix
        if isinstance(prefix, bytes):
            prefix = prefix.decode()
        client = _client()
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
    """``(state, info, finished_at)`` da una entry di meta o da AsyncResult."""
    if meta is None:
        result = celery_app.AsyncResult(job_id)
        info = result.info if isinstance(result.info, dict) else {}
        return result.state, info, _iso_date_done(result.date_done)

    state = meta.get("status") or "PENDING"
    raw = meta.get("result")
    return state, raw if isinstance(raw, dict) else {}, _iso_date_done(meta.get("date_done"))


def cancelled_jobs(job_ids: list[str]) -> set[str]:
    """Sottoinsieme di ``job_ids`` fermati da un cancel esplicito."""
    if not job_ids:
        return set()
    try:
        pipe = _client().pipeline()
        for job_id in job_ids:
            pipe.exists(f"{CANCELLED_PREFIX}{job_id}")
        return {job_id for job_id, hit in zip(job_ids, pipe.execute()) if hit}
    except redis.RedisError:
        return set()


def load_validated_config(case_dir: Path, processors: int | None) -> dict:
    """Rilegge config.json e lo rivalida con CaseConfig."""
    config_file = case_dir / "config.json"
    if not config_file.exists():
        raise ApiError(400, "config.missing", "Configurazione mancante")
    try:
        raw = json.loads(config_file.read_text())
        if processors:
            raw.setdefault("mesh", {})["processors"] = processors
        CaseConfig.model_validate(raw)
    except (json.JSONDecodeError, ValidationError) as exc:
        detail = (
            exc.errors() if isinstance(exc, ValidationError) else f"config.json non valido: {exc}"
        )
        raise ApiError(
            422,
            "config.invalid",
            detail
            if isinstance(detail, str)
            else "; ".join(f"{'.'.join(str(x) for x in e['loc'])}: {e['msg']}" for e in detail),
        )
    if processors:
        config_file.write_text(json.dumps(raw, indent=2))
    return raw


def case_dir_or_404(case_id: str) -> Path:
    validate_case_id(case_id)
    case_dir = safe_join(settings.cases_root, case_id)

    if not case_dir.exists():
        raise ApiError(404, "case.not_found", "Caso non trovato")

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
                db.upsert_case(case_dir.name, meta, case_dir)
                return True
        return False


def record_run(case_dir: Path, job_id: str, kind: str, processors: int | None):
    """Storico run per il caso (case.json + indice DB/Redis)."""
    meta_file = case_dir / "case.json"
    if not meta_file.exists():
        return

    with case_json_lock(case_dir):
        meta = read_json_or_500(meta_file, "case.json")
        meta["last_job_id"] = job_id

        runs = meta.setdefault("runs", [])
        runs.append(
            {
                "job_id": job_id,
                "kind": kind,
                "processors": processors,
                "dispatched_at": _now_iso(),
            }
        )
        meta["runs"] = runs[-50:]

        write_text_atomic(meta_file, json.dumps(meta, indent=2))
    index_job_case(job_id, case_dir.name)
    db.upsert_case(case_dir.name, meta, case_dir)
    try:
        from app.routers import cases as cases_router

        cases_router.index_case_metadata(case_dir.name, meta)
        cases_router.invalidate_case_meta_cache(case_dir)
    except Exception:
        pass


def _map_run_status(celery_state: str, kind: str, step: str | None, cancelled: bool = False) -> str:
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
    """Finestra fissa di un minuto per caso, contata su Redis."""
    try:
        client = _client()
        key = f"ratelimit:jobs:{case_id}:{int(time.time() // 60)}"
        count = client.incr(key)
        if count == 1:
            client.expire(key, 120)
    except redis.RedisError:
        return
    if count > settings.job_rate_limit_per_minute:
        raise ApiError(
            429,
            "job.rate_limited",
            "Troppi avvii di job in un minuto su questo caso: attendi e riprova",
        )


def queued_job_is_active(job_id: str) -> bool:
    """True se il job possiede ancora il marcatore "queued" sul caso."""
    try:
        client = _client()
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
