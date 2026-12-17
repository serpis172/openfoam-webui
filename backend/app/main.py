import logging
from pathlib import Path

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app import sessions
from app.config import settings
from app.routers import auth, cases, files, geometry, jobs, results, terminal, users, validation
from app.security import require_auth, require_case_access
from app.version import __version__

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)

app = FastAPI(
    title="OpenFOAM Web UI",
    version=__version__,
    description="Interfaccia web completa per OpenFOAM, senza reverse proxy.",
)

origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]


def check_production_settings() -> None:
    """Blocca l'avvio in produzione con una configurazione aperta.

    Un container che parte "sano" senza API_KEY e con CORS '*' espone
    l'esecuzione di OpenFOAM a chiunque raggiunga la porta. Meglio un
    errore chiaro all'avvio che un servizio silenziosamente insicuro.
    """
    if settings.app_env.strip().lower() not in {"production", "prod"}:
        return
    problems = []
    if not settings.api_key:
        problems.append("API_KEY non impostata")
    if "*" in [o.strip() for o in settings.cors_origins.split(",") if o.strip()]:
        problems.append("CORS_ORIGINS non puo' essere '*'")
    if problems:
        raise RuntimeError("Configurazione di produzione non valida: " + "; ".join(problems))


check_production_settings()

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
def cleanup_cases_on_startup() -> None:
    """Pulizia dei casi oltre il TTL all'avvio (Fase 4.4)."""
    from app.routers.cases import cleanup_old_cases

    try:
        removed = cleanup_old_cases()
        if removed:
            logging.info("Pulizia all'avvio: rimossi %d casi vecchi", len(removed))
    except Exception as exc:  # la pulizia non deve impedire l'avvio
        logging.warning("Pulizia casi all'avvio fallita: %s", exc)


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


@app.get("/api/health")
def health():
    """Liveness (sempre 200 se il processo risponde) + stato di Redis, da cui
    dipendono code, lock e WebSocket: se e' giu' la UI puo' avvisare."""
    try:
        redis_ok = bool(sessions.redis_client().ping())
    except Exception:
        redis_ok = False
    return {
        "status": "ok",
        "app": "OpenFOAM Web UI",
        "version": __version__,
        "redis": redis_ok,
        "auth_required": bool(settings.api_key) or sessions.auth_enabled(),
    }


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