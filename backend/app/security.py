import hmac
import ipaddress
import json
import re
from pathlib import Path
from urllib.parse import urlparse

from fastapi import HTTPException
from starlette.requests import HTTPConnection, Request

from app import sessions
from app.config import settings
from app.errors import ApiError


def _session_identity(username: str, auth_version: int | None = None) -> dict:
    """Identità dalla sessione: l'utente deve esistere ancora ed essere attivo.

    ``auth_version`` confronta la versione salvata nella sessione con quella
    corrente dell'utente: cambio password, ruolo o stato la incrementano e
    tutte le vecchie sessioni decadono.
    """

    from app import users

    record = users.get_user(username)
    if record is not None:
        if record.get("disabled", False):
            raise ApiError(401, "auth.disabled", "Account disattivato")
        if auth_version is not None:
            current = int(record.get("auth_version", 0) or 0)
            if int(auth_version or 0) != current:
                raise ApiError(401, "auth.session_revoked", "Sessione non più valida")
        return {
            "username": record["username"],
            "role": record.get("role", "user"),
            "source": "session",
        }

    env_user = (settings.auth_username or "").strip().lower()
    if username.strip().lower() == env_user and sessions._configured_password_hash():
        return {"username": env_user, "role": "admin", "source": "session"}

    # Utente cancellato dopo il login (o sessione di un account non più valido).
    raise ApiError(401, "auth.required", "Autenticazione richiesta")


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
    routers/jobs/ws.py::case_ws (cookie di sessione o API key nel primo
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
        identity = _session_identity(record["username"], record.get("auth_version", 0))
        conn.state.identity = identity
        return identity["username"]

    if not sessions.auth_enabled() and not settings.api_key:
        conn.state.identity = {
            "username": "anonymous",
            "role": "admin",
            "source": "anonymous",
        }
        return "anonymous"

    raise ApiError(401, "auth.required", "Autenticazione richiesta")


def require_api_key(conn: HTTPConnection) -> None:
    """Nome storico, stesso comportamento di require_auth.

    Prende HTTPConnection e non APIKeyHeader: quest'ultimo richiede un
    Request e fa crollare le route WebSocket con TypeError. Le WebSocket
    si autenticano nell'handshake (vedi routers/jobs/ws.py::case_ws),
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
            raise ApiError(
                403, "case.forbidden_owner", "Solo il proprietario può eseguire questa operazione"
            )
        return

    if owner == username:
        return

    if not owner_only and username in shared:
        return

    raise ApiError(403, "case.forbidden", "Accesso negato a questo caso")


def find_case_for_job(job_id: str) -> str | None:
    """Trova il caso di un job: indice Redis O(1), scansione solo se manca.

    ``record_run`` scrive job_id -> case_id in un hash Redis. La scansione
    di tutte le cartelle/case.json resta come fallback (indice perso,
    Redis giu', storico precedente all'indice) e ripopola l'indice.
    """
    from app import db
    from app.routers import jobs

    indexed = jobs.lookup_job_case(job_id) or db.lookup_job_case(job_id)
    if indexed:
        # ripopola l'indice Redis se la voce arrivava solo dal DB
        jobs.index_job_case(job_id, indexed)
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
            raise ApiError(403, "job.forbidden", "Accesso negato a questo job")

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
        raise ApiError(400, "path.invalid", "Percorso vuoto")

    if ".." in relpath.split("/"):
        raise ApiError(400, "path.invalid", "Percorso non valido")

    if relpath.startswith("/"):
        raise ApiError(400, "path.invalid", "Percorso assoluto non valido")

    return relpath


def safe_join(root: Path, relpath: str) -> Path:
    root = root.resolve()
    relpath = validate_relpath(relpath)
    target = (root / relpath).resolve()

    if not target.is_relative_to(root):
        raise ApiError(400, "path.invalid", "Percorso fuori dalla radice")

    return target


def validate_case_id(case_id: str) -> str:
    if not re.match(r"^[a-zA-Z0-9_-]{6,64}$", case_id):
        raise ApiError(400, "case.invalid_id", "case_id non valido")
    return case_id


def _trusted_networks() -> list:
    nets = []
    for entry in settings.trusted_proxies_list:
        try:
            nets.append(ipaddress.ip_network(entry, strict=False))
        except ValueError:
            continue
    return nets


def _is_trusted(host: str, nets: list) -> bool:
    try:
        addr = ipaddress.ip_address(host)
    except ValueError:
        return False
    return any(addr in net for net in nets)


def client_ip(request: Request) -> str:
    """IP reale del client: X-Forwarded-For solo se viene da un proxy fidato."""
    direct = request.client.host if request.client else "unknown"
    nets = _trusted_networks()
    if not nets or not _is_trusted(direct, nets):
        return direct
    forwarded = request.headers.get("x-forwarded-for", "")
    for candidate in reversed([p.strip() for p in forwarded.split(",") if p.strip()]):
        try:
            ipaddress.ip_address(candidate)
        except ValueError:
            continue
        if not _is_trusted(candidate, nets):
            return candidate
    return forwarded.split(",")[0].strip() if forwarded.strip() else direct


UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


def _normalize_origin(value: str) -> str | None:
    try:
        parsed = urlparse(value.strip())
    except ValueError:
        return None
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    return f"{parsed.scheme}://{parsed.netloc}".lower()


def _origin_allowed(source: str, host: str, allowed: set[str]) -> bool:
    origin = _normalize_origin(source)
    if origin is None:
        return False
    if origin.split("://", 1)[1] == (host or "").strip().lower():
        return True
    return origin in allowed


def _csrf_token_valid(request: Request) -> bool:
    header = request.headers.get("x-csrf-token", "")
    cookie = request.cookies.get(sessions.CSRF_COOKIE, "")
    return bool(header and cookie) and hmac.compare_digest(header, cookie)


def csrf_allowed(request: Request) -> bool:
    """Controllo CSRF per le mutazioni: Origin/Referer/Sec-Fetch-Site.

    Le richieste senza questi header (script, curl, test) passano; i browser
    li mandano sempre sulle richieste cross-origin. Stessa origine o origine
    in CORS_ORIGINS o token doppio (cookie + header X-CSRF-Token).
    """
    if not settings.csrf_enabled:
        return True
    if request.method.upper() not in UNSAFE_METHODS:
        return True

    host = request.headers.get("host", "")
    allowed = {
        o.strip().rstrip("/").lower()
        for o in settings.cors_origins.split(",")
        if o.strip() and o.strip() != "*"
    }
    origin = request.headers.get("origin")
    referer = request.headers.get("referer")
    fetch_site = request.headers.get("sec-fetch-site", "").strip().lower()

    if fetch_site in {"same-origin", "none"}:
        return True
    if not origin and not referer and not fetch_site:
        return True

    source = origin or referer or ""
    if source and source.strip().lower() != "null" and _origin_allowed(source, host, allowed):
        return True
    return _csrf_token_valid(request)
