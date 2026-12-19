"""Router jobs diviso in moduli (Fase A del 16° ciclo).

L'API pubblica resta ``app.routers.jobs``: questo ``__init__`` ri-esporta
tutte le funzioni usate da casi, test e script e combina i router dei
sottotmoduli (``runs``, ``logs``, ``export``, ``ws``) sotto un unico
``router`` con gli stessi percorsi di prima.
"""

from fastapi import APIRouter

from . import export, logs, runs, ws
from .export import (  # noqa: F401
    case_export,
    case_forces,
    case_mesh_report,
    case_report,
    compare_runs,
    export_case_report,
)
from .locks import (  # noqa: F401
    API_LOCK_TTL_SECONDS as API_LOCK_TTL_SECONDS,
)
from .locks import (
    CaseWriteLock as CaseWriteLock,
)
from .locks import (
    case_write_lock as case_write_lock,
)
from .locks import (
    queued_case_reservation as queued_case_reservation,
)
from .locks import (
    release_queued_job_marker as release_queued_job_marker,
)
from .logs import (  # noqa: F401
    case_log_content,
    case_log_download,
    case_logs,
    case_residuals,
)
from .reconcile import reconcile_run_history  # noqa: F401
from .runs import (  # noqa: F401
    RunRequest,
    _dispatch,
    cancel_job,
    delete_run,
    job_status,
    list_runs,
    run_case,
    run_mesh_only,
)
from .state import (  # noqa: F401  (ri-esportati per compatibilità)
    CANCELLED_PREFIX,
    JOB_CASE_INDEX_KEY,
    LOCK_PREFIX,
    QUEUED_JOB_CASE_PREFIX,
    QUEUED_JOB_ID_PREFIX,
    QUEUED_JOB_LOCK_TTL_SECONDS,
    TERMINAL_RUN_STATUSES,
    _iso_date_done,
    _map_run_status,
    _now_iso,
    _set_run_outcome,
    _task_state,
    bulk_task_meta,
    cancelled_jobs,
    case_dir_or_404,
    case_is_busy,
    celery_app,
    enforce_job_rate_limit,
    ensure_case_free,
    index_job_case,
    load_validated_config,
    lookup_job_case,
    make_async_redis,
    queued_job_is_active,
    record_run,
    redis_client,
    remove_job_case,
    settings,
)
from .ws import (  # noqa: F401
    HEARTBEAT_CLOSE_CODE,
    HEARTBEAT_INTERVAL_SECONDS,
    HEARTBEAT_TIMEOUT_SECONDS,
    Heartbeat,
    case_ws,
)

router = APIRouter()
router.include_router(runs.router)
router.include_router(logs.router)
router.include_router(export.router)
router.include_router(ws.router)
