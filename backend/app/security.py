import hmac
import json
import re
from pathlib import Path

from fastapi import HTTPException
from starlette.requests import HTTPConnection

from app import sessions
from app.config import settings


def _session_identity(username: str) -> dict:
    """Identità dalla sessione: l'utente deve esistere ancora ed essere attivo."""

    from app import users

    record = users.get_user(username)
    if record is not None:
        if record.get("disabled", False):
            raise HTTPException(status_code=401, detail="Account disattivato")
        return {
            "username": record["username"],
            "role": record.get("role", "user"),
            "source": "session",
        }

    env_user = (settings.auth_username or "").strip().lower()
    if username.strip().lower() == env_user and sessions._configured_password_hash():
        return {"username": env_user, "role": "admin", "source": "session"}

    # Utente cancellato dopo il login (o sessione di un account non più valido).
    raise HTTPException(status_code=401, detail="Autenticazione richiesta")


def require_auth(conn: HTTPConnection) -> str:
    """Guardia unica di tutte le API: sessione (cookie) oppure API key.

    Ordine voluto:
    1. API key valida -> ok. Serve a script/CI e ai deploy esistenti che la
       usano gia', anche quando l'autenticazione a password e' attiva.
    2. Cookie di sessione valido -> ok, l'identita' e' l'utente (con ruolo).
    3. Nessuna delle due e nessuna autenticazione configurata -> ok (uso
       locale/esplicitamente aperto).
    4. Altrimenti 401.

    L'identita' viene salvata in ``conn.state.identity`` per i controlli di
    accesso ai casi (vedi ``require_case_access``).

    Le WebSocket non passano di qui: l'handshake le autentica in
    routers/jobs.py::case_ws (cookie di sessione o API key nel primo
    messaggio), perche' il browser non manda header su una WebSocket.
    """
    if conn.scope["type"] == "websocket":
        return "websocket"

    if settings.api_key:
        key = conn.headers.get("x-api-key")
        if key and hmac.compare_digest(key, settings.api_key):
            conn.state.identity = {
                "username": "api-key",
                "role": "admin",
                "source": "api_key",
            }
            return "api-key"

    record = sessions.get_session(conn.cookies.get(sessions.SESSION_COOKIE))
    if record is not None:
        identity = _session_identity(record["username"])
        conn.state.identity = identity
        return identity["username"]

    if not sessions.auth_enabled() and not settings.api_key:
        conn.state.identity = {
            "username": "anonymous",
            "role": "admin",
            "source": "anonymous",
        }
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


def current_identity(conn: HTTPConnection) -> dict:
    identity = getattr(getattr(conn, "state", None), "identity", None)
    if isinstance(identity, dict):
        return identity
    return {"username": "anonymous", "role": "admin", "source": "anonymous"}


def _read_meta(case_id: str) -> dict | None:
    try:
        validate_case_id(case_id)
    except HTTPException:
        return None
    phase = settings.cases_root / case_id
    if not phase.is_dir():
        return None
    meta_file = phase / "case.json"
    if not meta_file.exists():
        return None
    try:
        data = json.loads(meta_file.read_text())
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def check_case_access(conn: HTTPConnection, case_id: str, *, owner_only: bool = False) -> None:
    identity = current_identity(conn)
    if identity.get("role") == "admin":
        return

    username = identity.get("username")
    meta = _read_meta(case_id)
    if meta is None:
        # lascia che l'endpoint risponda 404 con il suo messaggio
        return

    owner = meta.get("owner")
    shared = meta.get("shared_with") or []

    if owner is None:
        # caso legacy senza proprietario: visibile a tutti, modificabile
        # solo da un admin (owner_only)
        if owner_only:
            raise HTTPException(status_code=403, detail="Solo il proprietario può eseguire questa operazione")
        return

    if owner == username:
        return

    if not owner_only and username in shared:
        return

    raise HTTPException(status_code=403, detail="Accesso negato a questo caso")


def find_case_for_job(job_id: str) -> str | None:
    """Trova il caso di un job: indice Redis O(1), scansione solo se manca.

    ``record_run`` scrive job_id -> case_id in un hash Redis. La scansione
    di tutte le cartelle/case.json resta come fallback (indice perso,
    Redis giu', storico precedente all'indice) e ripopola l'indice.
    """
    from app.routers import jobs

    indexed = jobs.lookup_job_case(job_id)
    if indexed:
        try:
            validate_case_id(indexed)
            if (settings.cases_root / indexed).is_dir():
                return indexed
        except HTTPException:
            pass

    if not settings.cases_root.exists():
        return None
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
        if meta.get("last_job_id") == job_id:
            jobs.index_job_case(job_id, case_dir.name)
            return case_dir.name
        if any(r.get("job_id") == job_id for r in meta.get("runs", []) if isinstance(r, dict)):
            jobs.index_job_case(job_id, case_dir.name)
            return case_dir.name
    return None


def require_case_access(conn: HTTPConnection) -> None:
    """Dipendenza per le rotte con ``{case_id}`` o ``{job_id}`` nel path."""

    if conn.scope["type"] == "websocket":
        return
    identity = current_identity(conn)
    if identity.get("role") == "admin":
        return

    path_params = conn.path_params or {}
    case_id = path_params.get("case_id")
    if not case_id:
        job_id = path_params.get("job_id")
        if not job_id:
            return
        case_id = find_case_for_job(job_id)
        if case_id is None:
            raise HTTPException(status_code=403, detail="Accesso negato a questo job")

    check_case_access(conn, case_id)


def require_case_owner(conn: HTTPConnection, case_id: str) -> None:
    check_case_access(conn, case_id, owner_only=True)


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
