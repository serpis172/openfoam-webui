import logging
import shutil
import tempfile
import time
import uuid
from pathlib import Path

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from app import db, sessions
from app.config import settings
from app.errors import error_payload
from app.logging_config import configure_logging, request_id_var
from app.routers import (
    auth,
    cases,
    files,
    geometry,
    jobs,
    meta,
    results,
    system,
    terminal,
    users,
    validation,
)
from app.security import csrf_allowed, require_auth, require_case_access
from app.version import __version__

configure_logging(settings.log_format)

app = FastAPI(
    title="OpenFOAM Web UI",
    version=__version__,
    description="Interfaccia web completa per OpenFOAM, senza reverse proxy.",
)

origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]


def check_production_settings() -> None:
    """Blocca l'avvio in produzione con una configurazione aperta.

    Un container che parte "sano" senza API_KEY e con CORS '*' espone
    l'esecuzione di OpenFOAM a chiunque raggiunga la porta. Serve anche
    almeno una credenziale di accesso (AUTH_PASSWORD/HASH o un utente in
    users.json), altrimenti l'API e' protetta ma nessuno puo' usarla.
    Meglio un errore chiaro all'avvio che un servizio silenziosamente insicuro.
    """
    if not settings.is_production:
        return
    problems = []
    if not settings.api_key:
        problems.append("API_KEY non impostata")
    if not sessions.has_configured_credentials():
        problems.append(
            "nessuna credenziale utente: imposta AUTH_PASSWORD o AUTH_PASSWORD_HASH "
            "(oppure crea un utente in users.json)"
        )
    if "*" in [o.strip() for o in settings.cors_origins.split(",") if o.strip()]:
        problems.append("CORS_ORIGINS non puo' essere '*'")
    if problems:
        raise RuntimeError("Configurazione di produzione non valida: " + "; ".join(problems))
    if not settings.session_cookie_secure:
        logging.warning(
            "SESSION_COOKIE_SECURE=false in produzione: attivalo quando il "
            "servizio gira dietro HTTPS."
        )


check_production_settings()

# Header di sicurezza comuni a tutte le risposte. La CSP consente solo
# risorse della stessa origine (piu' blob/data per modelli e icone), nessuno
# script inline e nessun framing da altri siti.
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data: blob:; font-src 'self' data:; "
        "connect-src 'self' ws: wss:; worker-src 'self' blob:; "
        "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    ),
}


def _apply_security_headers(request: Request, response) -> None:
    for name, value in SECURITY_HEADERS.items():
        response.headers.setdefault(name, value)
    if settings.is_production:
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    path = request.url.path
    if path.startswith("/assets/"):
        response.headers.setdefault("Cache-Control", "public, max-age=31536000, immutable")
    else:
        # index.html, fallback SPA e API: mai in cache (build e dati cambiano)
        response.headers.setdefault("Cache-Control", "no-store")


@app.middleware("http")
async def security_middleware(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
    token = request_id_var.set(request_id)
    started = time.monotonic()
    try:
        path = request.url.path
        if settings.is_production and (
            path in {"/docs", "/redoc", "/openapi.json"} or path.startswith("/docs/")
        ):
            response = JSONResponse({"detail": "Not found"}, status_code=404)
            _apply_security_headers(request, response)
            response.headers.setdefault("X-Request-ID", request_id)
            return response
        if path.startswith("/api/") and not csrf_allowed(request):
            response = JSONResponse(
                {"detail": "Richiesta cross-origin bloccata", "code": "csrf.blocked"},
                status_code=403,
            )
            _apply_security_headers(request, response)
            response.headers.setdefault("X-Request-ID", request_id)
            return response
        # Limite di body: upload fino a MAX_UPLOAD_MB + margine per multipart.
        content_length = request.headers.get("content-length")
        if content_length and content_length.isdigit():
            limit = settings.max_upload_mb * 1024 * 1024 + 64 * 1024 * 1024
            if int(content_length) > limit:
                response = JSONResponse(
                    {"detail": "Richiesta troppo grande", "code": "file.too_large"},
                    status_code=413,
                )
                _apply_security_headers(request, response)
                response.headers.setdefault("X-Request-ID", request_id)
                return response
        response = await call_next(request)
        _apply_security_headers(request, response)
        response.headers.setdefault("X-Request-ID", request_id)
        logging.getLogger("app.access").info(
            "%s %s %s %.1fms",
            request.method,
            path,
            response.status_code,
            (time.monotonic() - started) * 1000,
            extra={"request_id": request_id, "status": response.status_code},
        )
        return response
    finally:
        request_id_var.reset(token)


# ponytail: allow_origins=["*"] + allow_credentials=True e' un mix pericoloso
# (e i browser lo rifiutano comunque). Credenziali solo con origini esplicite.
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials="*" not in origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def migrate_metadata_db_on_startup() -> None:
    """Prepara SQLite e importa i case.json esistenti (idempotente)."""
    if not db.init():
        return
    try:
        imported = db.import_cases()
        if imported:
            logging.info("Database metadati: importati %d casi", imported)
    except Exception as exc:  # il DB non deve impedire l'avvio
        logging.warning("Import metadati nel DB fallito: %s", exc)


@app.on_event("startup")
def reconcile_run_history_on_startup() -> None:
    """Riconcilia le run senza esito dopo un riavvio o la scadenza Redis."""
    from app.routers.jobs import reconcile_run_history

    try:
        reconciled = reconcile_run_history()
        if reconciled:
            logging.info("Riconciliate %d run senza esito", len(reconciled))
    except Exception as exc:  # la riconciliazione non deve impedire l'avvio
        logging.warning("Riconciliazione run all'avvio fallita: %s", exc)


def probe_data_root_writable() -> bool:
    """Scrive e cancella un file temporaneo in DATA_ROOT: il volume e' usabile?"""
    try:
        settings.data_root.mkdir(parents=True, exist_ok=True)
        fd, name = tempfile.mkstemp(dir=str(settings.data_root), prefix=".health-")
        try:
            with open(fd, "wb") as fh:
                fh.write(b"ok")
        finally:
            Path(name).unlink(missing_ok=True)
        return True
    except OSError:
        return False


@app.get("/api/health")
def health():
    """Liveness (sempre 200 se il processo risponde) + stato di Redis, da cui
    dipendono code, lock e WebSocket: se e' giu' la UI puo' avvisare.
    Include anche worker Celery, lunghezza coda e spazio disco."""
    try:
        r = sessions.redis_client()
        redis_ok = bool(r.ping())
    except Exception:
        r = None
        redis_ok = False

    queue = None
    worker_online = False
    if redis_ok and r is not None:
        try:
            queue = int(r.llen("celery"))
        except Exception:
            queue = None
        try:
            from app.celery_app import celery_app

            worker_online = bool(celery_app.control.ping(timeout=0.25))
        except Exception:
            worker_online = False

    disk = None
    try:
        usage = shutil.disk_usage(settings.data_root)
        free_mb = int(usage.free / (1024 * 1024))
        disk = {
            "free_mb": free_mb,
            "total_mb": int(usage.total / (1024 * 1024)),
            "used_percent": round(100 * usage.used / usage.total, 1) if usage.total else 0,
            "writable": probe_data_root_writable(),
            "low_space": free_mb < settings.min_free_mb,
        }
    except OSError:
        disk = None

    healthy = disk is None or disk["writable"]
    return {
        "status": "ok" if healthy else "degraded",
        "app": "OpenFOAM Web UI",
        "version": __version__,
        "redis": redis_ok,
        "worker": worker_online,
        "queue": queue,
        "disk": disk,
        "auth_required": bool(settings.api_key) or sessions.auth_enabled(),
    }


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    """Aggiunge code/message/params stabili a ogni errore HTTP."""
    return JSONResponse(
        status_code=exc.status_code,
        content=error_payload(exc),
        headers=getattr(exc, "headers", None),
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logging.exception("Errore non gestito: %s", exc)
    return JSONResponse(
        status_code=500,
        content={
            "detail": "Errore interno del server",
            "type": exc.__class__.__name__,
        },
    )


# Auth senza dipendenza: login/logout/session devono rispondere anche a chi
# non ha ancora una sessione.
app.include_router(auth.router, prefix="/api/auth")

_auth = [Depends(require_auth)]
_case_auth = [Depends(require_auth), Depends(require_case_access)]
app.include_router(cases.router, prefix="/api/cases", dependencies=_case_auth)
app.include_router(jobs.router, prefix="/api/jobs", dependencies=_case_auth)
app.include_router(files.router, prefix="/api/files", dependencies=_case_auth)
app.include_router(geometry.router, prefix="/api/geometry", dependencies=_case_auth)
app.include_router(results.router, prefix="/api/results", dependencies=_case_auth)
app.include_router(validation.router, prefix="/api/validation", dependencies=_case_auth)
app.include_router(terminal.router, prefix="/api/terminal", dependencies=_case_auth)
app.include_router(users.router, prefix="/api/users", dependencies=_auth)
app.include_router(meta.router, prefix="/api/meta", dependencies=_auth)
app.include_router(system.router, prefix="/api/system", dependencies=_auth)

if sessions.auth_enabled() and not sessions.has_credentials():
    logging.warning(
        "AUTH_MODE=password ma nessuna password configurata: nessuno potra' "
        "accedere. Imposta AUTH_PASSWORD o AUTH_PASSWORD_HASH nel .env."
    )

if not settings.api_key and not sessions.auth_enabled():
    logging.warning(
        "API_KEY non impostata: tutti gli endpoint /api sono aperti a chiunque "
        "raggiunga questo host. Imposta API_KEY in .env prima di esporre il servizio."
    )


def safe_static_path(static_dir: Path, full_path: str) -> Path | None:
    """File statico dentro ``static_dir``, o None se il percorso ne esce.

    ``full_path`` arriva dall'URL: senza il controllo ``is_relative_to`` un
    ``GET /../../etc/passwd`` risolveva fuori dalla cartella del frontend e
    veniva servito. Estratta come funzione per poterla testare senza dover
    costruire ``dist/`` (le route si registrano all'import, in base
    all'esistenza della cartella).
    """
    root = static_dir.resolve()
    file_path = (static_dir / full_path).resolve()

    if file_path.is_relative_to(root) and file_path.is_file():
        return file_path
    return None


static_dir: Path = settings.static_dir

if static_dir.exists():
    assets_dir = static_dir / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_frontend(full_path: str):
        if full_path.startswith(("api/", "docs", "redoc", "openapi.json")):
            return JSONResponse({"detail": "Not found"}, status_code=404)

        # ponytail: full_path arriva da URL, "../../etc/passwd" risolverebbe
        # fuori da static_dir senza il controllo is_relative_to.
        file_path = safe_static_path(static_dir, full_path)

        if file_path is not None:
            return FileResponse(file_path)

        index_file = static_dir / "index.html"
        if index_file.exists():
            return FileResponse(index_file)

        return {
            "message": "Frontend non costruito. Esegui: cd frontend && npm run build",
            "docs": "/docs",
        }
else:

    @app.get("/")
    def root():
        return {
            "message": "Frontend non costruito. Esegui: cd frontend && npm run build",
            "docs": "/docs",
        }
