import hmac
import re
from pathlib import Path

from fastapi import HTTPException, Request, Security
from fastapi.security import APIKeyHeader

from app import sessions
from app.config import settings

_api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


def require_auth(
    request: Request,
    key: str | None = Security(_api_key_header),
) -> str:
    """Guardia unica di tutte le API: sessione (cookie) oppure API key.

    Ordine voluto:
    1. API key valida -> ok. Serve a script/CI e ai deploy esistenti che la
       usano gia', anche quando l'autenticazione a password e' attiva.
    2. Cookie di sessione valido -> ok, l'identita' e' l'utente.
    3. Nessuna delle due e nessuna autenticazione configurata -> ok (uso
       locale/esplicitamente aperto).
    4. Altrimenti 401.

    `WWW-Authenticate` non e' impostato con Bearer: il browser non deve
    aprire il popup nativo di basic auth, il login e' una pagina dell'app.
    """

    if key and settings.api_key and hmac.compare_digest(key, settings.api_key):
        return "api-key"

    token = request.cookies.get(sessions.SESSION_COOKIE)
    record = sessions.get_session(token)
    if record is not None:
        return record["username"]

    if not sessions.auth_enabled() and not settings.api_key:
        return "anonymous"

    raise HTTPException(status_code=401, detail="Autenticazione richiesta")


def require_api_key(
    request: Request,
    key: str | None = Security(_api_key_header),
) -> None:
    """Nome storico, stesso comportamento di require_auth.

    Tenuto perche' e' importato in punti esterni al router e in test; non
    aggiunge nulla a require_auth, e' solo un alias.
    """

    require_auth(request, key)


def session_from_cookies(cookies: dict) -> dict | None:
    """Usato dall'handshake WebSocket, dove FastAPI non applica le
    dependency `Security` (il browser non puo' mandare header custom su un
    WebSocket)."""

    return sessions.get_session(cookies.get(sessions.SESSION_COOKIE))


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
