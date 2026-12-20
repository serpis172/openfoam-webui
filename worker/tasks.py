"""Worker Celery: runtime dei job OpenFOAM.

Le pipeline sono divise in moduli (split Fase E, 15° ciclo):
- ``postprocessing.py``: parsing log, residui, checkMesh, archivio run
- ``mesh_pipeline.py``: check input, pulizia caso, meshing + preview
- ``run_pipeline.py``: sequenza solver, report, miniature
- ``terminal.py``: comandi allowlisted
- ``constants.py``: whitelist condivise con l'API (test di parità)

Questo modulo resta il punto d'ingresso (``celery -A tasks``), tiene lo
stato runtime (lock, processi attivi, scadenze) e riesporta tutti i nomi
pubblici di prima.
"""

import json
import logging
import os
import re
import shlex
import shutil
import signal
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import mesh_pipeline
import postprocessing
import redis
import run_pipeline
import terminal
from case_lock import CaseBusyError, CaseLock
from celery import Celery
from constants import ALLOWED_SOLVERS as ALLOWED_SOLVERS
from fsutil import case_json_lock, write_text_atomic
from mesh_pipeline import (
    STALE_POST_FILES as STALE_POST_FILES,
)
from mesh_pipeline import (
    _generate_mesh as _generate_mesh,
)
from mesh_pipeline import (
    _generate_mesh_locked as _generate_mesh_locked,
)
from mesh_pipeline import (
    check_mesh_inputs as check_mesh_inputs,
)
from mesh_pipeline import (
    clean_case as clean_case,
)
from postprocessing import (
    _LogTailer,
)
from postprocessing import (
    archive_run_results as archive_run_results,
)
from postprocessing import (
    extract_residuals as extract_residuals,
)
from postprocessing import (
    parse_check_mesh as parse_check_mesh,
)
from postprocessing import (
    parse_residuals as parse_residuals,
)
from postprocessing import (
    read_log_tail as read_log_tail,
)
from run_pipeline import _run_openfoam_case
from terminal import (
    ALLOWED_TERMINAL_COMMANDS as ALLOWED_TERMINAL_COMMANDS,
)
from terminal import (
    TERMINAL_COMMAND_TIMEOUT_SECONDS as TERMINAL_COMMAND_TIMEOUT_SECONDS,
)
from terminal import (
    _run_terminal_command,
)


class JsonLogFormatter(logging.Formatter):
    """Log JSON opzionale del worker (LOG_FORMAT=json), campi case_id/job_id."""

    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created))
            + f".{int(record.msecs):03d}Z",
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        for key in ("case_id", "job_id", "step"):
            value = getattr(record, key, None)
            if value is not None:
                entry[key] = value
        if record.exc_info:
            entry["exception"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False)


def configure_logging(log_format: str | None = None) -> None:
    fmt = (log_format or os.getenv("LOG_FORMAT", "text")).strip().lower()
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    handler = logging.StreamHandler(sys.stderr)
    if fmt == "json":
        handler.setFormatter(JsonLogFormatter())
    else:
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    root.handlers = [handler]


configure_logging()
logger = logging.getLogger("worker")

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
CASE_ROOT = Path(os.getenv("CASE_ROOT", "/data/cases"))
OPENFOAM_BASHRC = os.getenv("OPENFOAM_BASHRC", "/opt/openfoam2406/etc/bashrc")
JOB_TIMEOUT_SECONDS = int(os.getenv("JOB_TIMEOUT_SECONDS", "86400"))
RESULT_EXPIRES_SECONDS = int(os.getenv("RESULT_EXPIRES_SECONDS", str(7 * 86400)))
CASE_TTL_DAYS = int(os.getenv("CASE_TTL_DAYS", "30"))
CLEANUP_INTERVAL_SECONDS = int(os.getenv("CASE_CLEANUP_INTERVAL_SECONDS", "3600"))

STEP_TIMEOUT_SECONDS = {
    "blockMesh": 900,
    "snappyHexMesh": 3600,
    "checkMesh": 600,
    "decomposePar": 900,
    "reconstructPar": 3600,
    "foamToVTK": 3600,
}

JOB_DEADLINES: dict[str, float] = {}
MAX_PROCESSORS = 64

celery = Celery("tasks", broker=REDIS_URL, backend=REDIS_URL)
celery.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="Europe/Rome",
    enable_utc=True,
    task_track_started=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    task_time_limit=JOB_TIMEOUT_SECONDS + 600,
    task_soft_time_limit=JOB_TIMEOUT_SECONDS,
    result_expires=RESULT_EXPIRES_SECONDS,
)
if CLEANUP_INTERVAL_SECONDS > 0:
    celery.conf.beat_schedule = {
        "cleanup-old-cases": {
            "task": "tasks.cleanup_old_cases",
            "schedule": float(max(60, CLEANUP_INTERVAL_SECONDS)),
        }
    }

ACTIVE_PROCESSES = {}
ACTIVE_LOCKS: dict[str, CaseLock] = {}

EVENT_CHANNEL = "case:{case_id}:events"
EVENT_LOG_BATCH_SECONDS = 0.5


def redis_client():
    return redis.Redis.from_url(REDIS_URL)


def publish_event(r, case_id: str, payload: dict) -> None:
    """Pubblica un evento sul canale Pub/Sub del caso (ROADMAP 2.2)."""
    try:
        r.publish(EVENT_CHANNEL.format(case_id=case_id), json.dumps(payload))
    except Exception:
        pass


def record_run_outcome(
    case_dir: Path, job_id: str | None, status: str, error: str | None = None
) -> None:
    """Persiste lo stato terminale della run in case.json."""
    if not job_id or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", job_id):
        return
    try:
        meta_file = case_dir / "case.json"
        if not meta_file.exists():
            return
        with case_json_lock(case_dir):
            meta = json.loads(meta_file.read_text())
            if not isinstance(meta, dict):
                return
            runs = meta.get("runs")
            if not isinstance(runs, list):
                return
            now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            found = False
            for entry in runs:
                if isinstance(entry, dict) and entry.get("job_id") == job_id:
                    entry["status"] = status
                    entry["finished_at"] = now
                    entry["error"] = error if status != "completed" else None
                    found = True
                    break
            if not found:
                return
            meta["updated_at"] = now
            write_text_atomic(meta_file, json.dumps(meta, indent=2))
    except Exception:
        pass


def _job_was_cancelled(job_id: str | None) -> bool:
    if not job_id:
        return False
    try:
        return bool(redis_client().get(f"cancelled:{job_id}"))
    except Exception:
        return False


def _run_with_outcome(self, case_id: str, fn):
    """Esegue il task e persiste esito/errore/finished_at nello storico."""
    job_id = self.request.id
    try:
        result = fn()
    except BaseException as exc:
        status = "cancelled" if _job_was_cancelled(job_id) else "failed"
        record_run_outcome(CASE_ROOT / case_id, job_id, status, str(exc))
        raise
    record_run_outcome(CASE_ROOT / case_id, job_id, "completed")
    return result


def find_openfoam_bashrc() -> Path:
    """Restituisce lo script d'ambiente OpenFOAM, o solleva un errore chiaro."""
    candidates = [Path(OPENFOAM_BASHRC)]
    for pattern in ("usr/lib/openfoam/openfoam*/etc/bashrc", "opt/openfoam*/etc/bashrc"):
        candidates.extend(sorted(Path("/").glob(pattern), reverse=True))

    for candidate in candidates:
        if candidate.is_file():
            return candidate

    raise RuntimeError(
        f"Ambiente OpenFOAM non trovato: {OPENFOAM_BASHRC} non esiste e nessuna "
        "installazione in /usr/lib/openfoam o /opt. Controlla OPENFOAM_BASHRC "
        "nel .env e che l'immagine del worker sia stata costruita "
        "correttamente (docker compose build worker)."
    )


def foam_command(args):
    # I parametri posizionali vanno azzerati prima di `source`: etc/bashrc
    # passa "$@" a config.sh/setup e, se resta il percorso di bashrc, si
    # richiama in ricorsione fino a esaurire lo stack (SIGSEGV).
    runner = (
        'bashrc="$1"; shift; cmd=("$@"); set --; '
        'source "$bashrc" >/dev/null 2>&1 || true; exec "${cmd[@]}"'
    )
    return [
        "/bin/bash",
        "-lc",
        runner,
        "openfoam-runner",
        str(find_openfoam_bashrc()),
        *args,
    ]


def kill_process_group(proc, grace_seconds: float = 5.0):
    """SIGTERM al process group, poi SIGKILL solo se serve davvero."""
    try:
        pgid = os.getpgid(proc.pid)
    except ProcessLookupError:
        return
    try:
        os.killpg(pgid, signal.SIGTERM)
        try:
            proc.wait(timeout=grace_seconds)
            return
        except subprocess.TimeoutExpired:
            pass
        os.killpg(pgid, signal.SIGKILL)
        proc.wait(timeout=5)
    except (ProcessLookupError, subprocess.TimeoutExpired):
        pass
    except Exception:
        pass


def job_deadline(job_id: str) -> float:
    """Scadenza assoluta del job: il primo step la fissa, gli altri la ereditano."""
    return JOB_DEADLINES.setdefault(job_id, time.time() + JOB_TIMEOUT_SECONDS)


def step_timeout(step_name: str) -> int:
    """Limite proprio dello step; il solver ricade sul budget del job."""
    return STEP_TIMEOUT_SECONDS.get(step_name, JOB_TIMEOUT_SECONDS)


def _step_deadline(
    job_id: str, step_name: str, timeout_seconds: int | None = None
) -> tuple[float, int]:
    """Scadenza dello step: il minore fra il suo limite e il budget residuo."""
    remaining = job_deadline(job_id) - time.time()

    if remaining <= 0:
        raise RuntimeError(
            f"Budget di esecuzione del job esaurito ({JOB_TIMEOUT_SECONDS} s) "
            f"prima di avviare {step_name}"
        )

    limit = int(min(timeout_seconds or step_timeout(step_name), remaining))
    return time.time() + limit, limit


def run_step(task, job_id, case_dir, step_name, args, timeout_seconds=None):
    deadline, limit = _step_deadline(job_id, step_name, timeout_seconds)
    case_id = case_dir.name
    task.update_state(
        state="RUNNING",
        meta={
            "case_id": case_id,
            "step": step_name,
            "command": " ".join(args),
        },
    )

    log_path = case_dir / f"log.{step_name}"
    r = redis_client()
    lock = ACTIVE_LOCKS.get(job_id)
    logger.info(
        "step avviato: %s",
        step_name,
        extra={"case_id": case_id, "job_id": job_id, "step": step_name},
    )

    publish_event(r, case_id, {"type": "step", "step": step_name, "state": "started"})

    with log_path.open("w", encoding="utf-8") as log:
        log.write("$ " + " ".join(shlex.quote(str(a)) for a in args) + "\n\n")
        log.flush()

        try:
            proc = subprocess.Popen(
                foam_command(args),
                cwd=str(case_dir),
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        except FileNotFoundError as exc:
            log.write(f"\n[errore] comando non trovato: {exc}\n")
            log.flush()
            raise RuntimeError(
                f"{step_name}: comando non disponibile nell'immagine del worker "
                f"({args[0] if args else step_name}). Per cfMesh serve il binario "
                f"cartesianMesh nell'immagine (vedi worker/Dockerfile)."
            ) from exc

        ACTIVE_PROCESSES[job_id] = proc
        tailer = _LogTailer(log_path)
        last_flush = 0.0

        try:
            while True:
                if r.get(f"cancel:{job_id}"):
                    kill_process_group(proc)
                    tailer.flush(r, case_id, step_name)
                    r.setex(f"cancelled:{job_id}", 86400, "1")
                    raise RuntimeError(f"Job annullato durante {step_name}")

                if time.time() > deadline:
                    kill_process_group(proc)
                    tailer.flush(r, case_id, step_name)
                    raise RuntimeError(f"Timeout durante {step_name} (limite {limit} s)")

                if lock is not None:
                    lock.extend()

                try:
                    rc = proc.wait(timeout=0.25)
                    break
                except subprocess.TimeoutExpired:
                    pass

                if time.monotonic() - last_flush >= EVENT_LOG_BATCH_SECONDS:
                    tailer.flush(r, case_id, step_name)
                    last_flush = time.monotonic()
        finally:
            ACTIVE_PROCESSES.pop(job_id, None)

    tailer.flush(r, case_id, step_name)
    publish_event(
        r,
        case_id,
        {
            "type": "step",
            "step": step_name,
            "state": "done" if rc == 0 else "failed",
            "returncode": rc,
        },
    )

    if rc != 0:
        tail = "\n".join(log_path.read_text(errors="ignore").splitlines()[-80:])
        raise RuntimeError(f"Step {step_name} fallito con codice {rc}\n{tail}")


def refresh_case_lock(job_id: str, min_interval: float = 0.0) -> None:
    """Rinnova il lock Redis del job anche fuori da ``run_step``."""
    lock = ACTIVE_LOCKS.get(job_id)
    if lock is not None:
        lock.extend(min_interval=min_interval)


def _run_locked(task, case_id: str, fn):
    """Esegue ``fn`` tenendo il lock Redis del caso (ROADMAP 1.4)."""
    lock = CaseLock(redis_client(), case_id)
    try:
        lock.acquire()
    except CaseBusyError as exc:
        raise RuntimeError(str(exc)) from exc

    job_id = task.request.id
    ACTIVE_LOCKS[job_id] = lock
    try:
        return fn()
    finally:
        ACTIVE_LOCKS.pop(job_id, None)
        JOB_DEADLINES.pop(job_id, None)
        lock.release()


def _validate_case_id(case_id: str) -> None:
    if not re.fullmatch(r"[a-zA-Z0-9_-]{6,64}", case_id or ""):
        raise ValueError(f"case_id non valido: {case_id!r}")


def cleanup_old_cases(now: datetime | None = None, ttl_days: int | None = None) -> int:
    """Pulizia TTL dei casi, eseguita dal beat del worker (Fase A6).

    Salta i casi con lock Redis attivo e, se Redis non risponde, non
    cancella nulla (meglio un ritardo che cancellare un caso in uso).
    """
    ttl = CASE_TTL_DAYS if ttl_days is None else ttl_days
    if ttl <= 0 or not CASE_ROOT.exists():
        return 0
    try:
        r = redis_client()
        r.ping()
    except Exception:
        return 0
    reference = now or datetime.now(timezone.utc)
    cutoff = reference - timedelta(days=ttl)
    removed = 0
    for case_dir in CASE_ROOT.iterdir():
        if not case_dir.is_dir():
            continue
        meta_file = case_dir / "case.json"
        try:
            meta = json.loads(meta_file.read_text()) if meta_file.exists() else {}
            raw = meta.get("updated_at") or meta.get("created_at") or ""
            stamp = datetime.fromisoformat(raw.replace("Z", "+00:00")) if raw else None
        except (OSError, ValueError, json.JSONDecodeError):
            stamp = None
        if stamp is None:
            continue
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        if stamp >= cutoff:
            continue
        try:
            if r.exists(f"lock:case:{case_dir.name}"):
                continue
            shutil.rmtree(case_dir)
            removed += 1
        except Exception as exc:
            logger.warning(
                "Pulizia caso %s fallita: %s", case_dir.name, exc, extra={"case_id": case_dir.name}
            )
    return removed


@celery.task(name="tasks.cleanup_old_cases")
def cleanup_old_cases_task(ttl_days: int | None = None):
    """Task periodico registrato in beat_schedule (o accodato dall'API admin)."""
    removed = cleanup_old_cases() if ttl_days is None else cleanup_old_cases(ttl_days=ttl_days)
    logger.info("Pulizia TTL: rimossi %d casi", removed)
    return {"removed": removed}


@celery.task(bind=True, name="tasks.generate_mesh_only")
def generate_mesh_only(self, case_id):
    _validate_case_id(case_id)
    logger.info("job mesh ricevuto", extra={"case_id": case_id, "job_id": self.request.id})
    return _run_with_outcome(
        self,
        case_id,
        lambda: _run_locked(self, case_id, lambda: _generate_mesh_only(self, case_id)),
    )


def _generate_mesh_only(self, case_id):
    """Job leggero: solo mesh + checkMesh + preview, niente solver."""
    job_id = self.request.id
    case_dir = CASE_ROOT / case_id

    if not case_dir.exists():
        raise FileNotFoundError(f"Caso non trovato: {case_id}")

    config = json.loads((case_dir / "config.json").read_text())
    mesh = config.get("mesh", {})

    processors = int(mesh.get("processors", 1))
    if not (1 <= processors <= MAX_PROCESSORS):
        raise ValueError(f"processors fuori range (1-{MAX_PROCESSORS}): {processors}")

    mesh_report = _generate_mesh(self, job_id, case_dir, config)

    return {"status": "mesh_completed", "case_id": case_id, "mesh_report": mesh_report}


@celery.task(bind=True, name="tasks.run_openfoam_case")
def run_openfoam_case(self, case_id):
    _validate_case_id(case_id)
    logger.info("job run ricevuto", extra={"case_id": case_id, "job_id": self.request.id})
    return _run_with_outcome(
        self, case_id, lambda: _run_locked(self, case_id, lambda: _run_openfoam_case(self, case_id))
    )


@celery.task(bind=True, name="tasks.run_terminal_command")
def run_terminal_command(self, case_id, command_name):
    """Esegue un comando allowlisted nella directory del caso."""
    _validate_case_id(case_id)
    case_dir = CASE_ROOT / case_id

    if not case_dir.exists():
        raise FileNotFoundError(f"Caso non trovato: {case_id}")

    if command_name not in ALLOWED_TERMINAL_COMMANDS:
        raise ValueError(f"Comando non consentito: {command_name!r}")

    return _run_with_outcome(
        self,
        case_id,
        lambda: _run_locked(
            self, case_id, lambda: _run_terminal_command(self, case_id, command_name)
        ),
    )


# Le pipeline non importano ``tasks`` (niente ciclo): ricevono questo modulo
# come oggetto ops e leggono gli attributi a runtime, cosi' i monkeypatch dei
# test su tasks.run_step / tasks.redis_client restano efficaci.
_THIS_MODULE = sys.modules[__name__]
for _pipeline_module in (mesh_pipeline, postprocessing, run_pipeline, terminal):
    _pipeline_module.bind_ops(_THIS_MODULE)
