import secrets
import time

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app import sessions, users
from app.config import settings
from app.errors import ApiError
from app.security import _session_identity, client_ip

router = APIRouter(tags=["auth"])


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=256)


def _attempt_keys(request: Request, username: str) -> list[str]:
    """Chiavi del rate limit: IP reale + username normalizzato.

    L'IP da solo non ferma un attacco distribuito sullo stesso account;
    l'username da solo permette di bloccare gli altri da un solo IP. Si
    controllano entrambi: ogni chiave ha la sua finestra e il suo backoff.
    """
    ip = client_ip(request)
    name = users.normalize_username(username)
    return [f"ip:{ip}", f"user:{name}"]


def _csrf_cookie(response: Response, token: str, max_age: int) -> None:
    response.set_cookie(
        sessions.CSRF_COOKIE,
        token,
        max_age=max_age,
        httponly=False,  # il JS lo legge per mandare X-CSRF-Token
        samesite="lax",
        secure=settings.session_cookie_secure,
        path="/",
    )


@router.get("/mode")
def auth_mode():
    """Cosa deve aspettarsi il frontend prima di disegnare il login.

    Pubblico di proposito: non rivela nulla di segreto (solo se il login e'
    attivo e quale utente esiste) e permette alla UI di mostrare la pagina
    giusta senza un 401 prima.
    """

    return {
        "required": sessions.auth_enabled() or bool(settings.api_key),
        "username": settings.auth_username if sessions.auth_enabled() else None,
        "session_ttl_hours": settings.session_ttl_hours,
        "store": sessions.store_kind(),
    }


@router.post("/login")
def login(payload: LoginRequest, request: Request, response: Response):
    if not sessions.has_credentials():
        raise ApiError(
            409,
            "auth.not_configured",
            "Autenticazione non configurata: imposta AUTH_PASSWORD (o "
            "AUTH_PASSWORD_HASH) nel .env del backend.",
        )

    keys = _attempt_keys(request, payload.username)
    retry_after = max((sessions.login_retry_after(key) for key in keys), default=0)
    if retry_after > 0:
        raise ApiError(
            429,
            "auth.rate_limited",
            "Troppi tentativi di accesso: riprova tra qualche minuto.",
            params={"retry_after": retry_after},
            headers={"Retry-After": str(retry_after)},
        )

    username = sessions.authenticate_user(payload.username, payload.password)
    if not username:
        for key in keys:
            sessions.register_failed_attempt(key)
        raise ApiError(401, "auth.invalid_credentials", "Utente o password non corretti")

    for key in keys:
        sessions.reset_attempts(key)
    session = sessions.create_session(username)

    response.set_cookie(
        sessions.SESSION_COOKIE,
        session["token"],
        max_age=session["ttl"],
        httponly=True,
        samesite="lax",
        secure=settings.session_cookie_secure,
        path="/",
    )
    _csrf_cookie(response, secrets.token_urlsafe(32), session["ttl"])

    return {
        "authenticated": True,
        "username": session["username"],
        "role": sessions.role_for(session["username"]),
        "expires_at": session["expires_at"],
    }


@router.post("/logout")
def logout(request: Request, response: Response):
    sessions.delete_session(request.cookies.get(sessions.SESSION_COOKIE))
    response.delete_cookie(sessions.SESSION_COOKIE, path="/")
    response.delete_cookie(sessions.CSRF_COOKIE, path="/")

    return {"authenticated": False}


@router.get("/session")
def current_session(request: Request):
    """Stato della sessione corrente. Sempre 200: e' una domanda, non un
    tentativo di accesso (un 401 qui farebbe lampeggiare la console a ogni
    avvio dell'app)."""

    record = sessions.get_session(request.cookies.get(sessions.SESSION_COOKIE))
    identity = None
    if record is not None:
        try:
            identity = _session_identity(record["username"], record.get("auth_version", 0))
        except HTTPException:
            # utente disattivato, eliminato o sessione revocata: non autenticato
            identity = None
            record = None

    return {
        "authenticated": identity is not None,
        "username": identity["username"] if identity else None,
        "role": identity["role"] if identity else None,
        "expires_at": record["expires_at"] if record else None,
        "required": sessions.auth_enabled() or bool(settings.api_key),
        "now": int(time.time()),
    }
