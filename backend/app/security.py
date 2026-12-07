import hmac
import re
from pathlib import Path

from fastapi import HTTPException
from starlette.requests import HTTPConnection

from app.config import settings


def require_api_key(conn: HTTPConnection) -> None:
    """Lucchetto minimo sulla porta, non un sistema utenti (upgrade a
    OAuth2/JWT quando servira' il multi-tenant). Senza API_KEY (deploy
    locale/dev) non controlla nulla.

    Prende HTTPConnection e non APIKeyHeader: quest'ultimo richiede un
    Request e fa crollare le route WebSocket con TypeError. Le WebSocket
    si autenticano col primo messaggio (vedi routers/jobs.py::case_ws),
    perche' i browser non possono impostare header su una WebSocket."""
    if not settings.api_key or conn.scope["type"] == "websocket":
        return
    key = conn.headers.get("x-api-key")
    if not key or not hmac.compare_digest(key, settings.api_key):
        raise HTTPException(status_code=401, detail="API key mancante o non valida")


def sanitize_filename(filename: str) -> str:
    filename = filename.replace("/", "_").replace("\\", "_")
    filename = re.sub(r"[^A-Za-z0-9._-]", "_", filename)
    return filename or "file"


def validate_relpath(relpath: str) -> str:
    relpath = relpath.strip().lstrip("/")

    if not relpath:
        raise HTTPException(status_code=400, detail="Percorso vuoto")

    if ".." in relpath.split("/"):
        raise HTTPException(status_code=400, detail="Percorso non valido")

    if relpath.startswith("/"):
        raise HTTPException(status_code=400, detail="Percorso assoluto non valido")

    return relpath


def safe_join(root: Path, relpath: str) -> Path:
    root = root.resolve()
    relpath = validate_relpath(relpath)
    target = (root / relpath).resolve()

    if not target.is_relative_to(root):
        raise HTTPException(status_code=400, detail="Percorso fuori dalla radice")

    return target


def validate_case_id(case_id: str) -> str:
    if not re.match(r"^[a-zA-Z0-9_-]{6,64}$", case_id):
        raise HTTPException(status_code=400, detail="case_id non valido")
    return case_id