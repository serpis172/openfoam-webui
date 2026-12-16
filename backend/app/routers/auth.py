import time

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app import sessions
from app.config import settings

router = APIRouter(tags=["auth"])


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=256)


def _client_key(request: Request) -> str:
    # Dietro un reverse proxy request.client e' il proxy: X-Forwarded-For
    # e' spoofabile, quindi il rate limit resta per-IP reale. Meglio
    # proteggere il login diretto che fidarsi di un header chiunque puo'
    # inventare.
    return request.client.host if request.client else "unknown"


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
        raise HTTPException(
            status_code=409,
            detail=(
                "Autenticazione non configurata: imposta AUTH_PASSWORD (o "
                "AUTH_PASSWORD_HASH) nel .env del backend."
            ),
        )

    client_key = _client_key(request)

    if sessions.too_many_attempts(client_key):
        raise HTTPException(
            status_code=429,
            detail="Troppi tentativi di accesso: riprova tra qualche minuto.",
        )

    username = sessions.authenticate_user(payload.username, payload.password)
    if not username:
        sessions.register_failed_attempt(client_key)
        raise HTTPException(status_code=401, detail="Utente o password non corretti")

    sessions.reset_attempts(client_key)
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

    return {"authenticated": False}


@router.get("/session")
def current_session(request: Request):
    """Stato della sessione corrente. Sempre 200: e' una domanda, non un
    tentativo di accesso (un 401 qui farebbe lampeggiare la console a ogni
    avvio dell'app)."""

    record = sessions.get_session(request.cookies.get(sessions.SESSION_COOKIE))

    role = sessions.role_for(record["username"]) if record else None
    return {
        "authenticated": record is not None,
        "username": record["username"] if record else None,
        "role": role,
        "expires_at": record["expires_at"] if record else None,
        "required": sessions.auth_enabled() or bool(settings.api_key),
        "now": int(time.time()),
    }
