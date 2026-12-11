import hmac
import re
from pathlib import Path

from fastapi import HTTPException
from starlette.requests import HTTPConnection

from app import sessions
from app.config import settings


def require_auth(conn: HTTPConnection) -> str:
    """Guardia unica di tutte le API: sessione (cookie) oppure API key.

    Ordine voluto:
    1. API key valida -> ok. Serve a script/CI e ai deploy esistenti che la
       usano gia', anche quando l'autenticazione a password e' attiva.
    2. Cookie di sessione valido -> ok, l'identita' e' l'utente.
    3. Nessuna delle due e nessuna autenticazione configurata -> ok (uso
       locale/esplicitamente aperto).
    4. Altrimenti 401.

    Le WebSocket non passano di qui: l'handshake le autentica in
    routers/jobs.py::case_ws (cookie di sessione o API key nel primo
    messaggio), perche' il browser non manda header su una WebSocket.
    """
    if conn.scope["type"] == "websocket":
        return "websocket"

    if settings.api_key:
        key = conn.headers.get("x-api-key")
        if key and hmac.compare_digest(key, settings.api_key):
            return "api-key"

    record = sessions.get_session(conn.cookies.get(sessions.SESSION_COOKIE))
    if record is not None:
        return record["username"]

    if not sessions.auth_enabled() and not settings.api_key:
        return "anonymous"

    raise HTTPException(status_code=401, detail="Autenticazione richiesta")


def require_api_key(conn: HTTPConnection) -> None:
    """Nome storico, stesso comportamento di require_auth.

    Prende HTTPConnection e non APIKeyHeader: quest'ultimo richiede un
    Request e fa crollare le route WebSocket con TypeError. Le WebSocket
    si autenticano nell'handshake (vedi routers/jobs.py::case_ws),
    perche' i browser non possono impostare header su una WebSocket."""
    if conn.scope["type"] == "websocket":
        return
    require_auth(conn)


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