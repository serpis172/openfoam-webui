"""Gestione utenti e ruoli (solo amministratori).

Le API sono protette da ``require_auth`` (vedi main.py) e qui si controlla
che l'identità corrente abbia ruolo ``admin``. In modalità aperta (nessuna
autenticazione configurata) l'identità è ``anonymous`` con ruolo admin, così
si possono creare i primi account dalla UI.
"""

from fastapi import APIRouter
from pydantic import BaseModel, Field
from starlette.requests import Request

from app import users
from app.errors import ApiError
from app.security import current_identity

router = APIRouter(tags=["users"])


class UserCreate(BaseModel):
    username: str = Field(min_length=2, max_length=64)
    password: str = Field(min_length=1, max_length=256)
    role: str = "user"


class UserUpdate(BaseModel):
    password: str | None = Field(default=None, min_length=1, max_length=256)
    role: str | None = None
    disabled: bool | None = None


def _require_admin(request: Request) -> None:
    if current_identity(request).get("role") != "admin":
        raise ApiError(403, "admin.required", "Solo un amministratore può gestire gli utenti")


@router.get("/directory")
def get_user_directory(request: Request):
    """Directory per la condivisione: utenti attivi, solo nome e ruolo.

    Serve al proprietario non amministratore che apre ShareDialog: la lista
    completa (GET /) resta riservata agli admin."""
    current_identity(request)
    return {"users": users.user_directory()}


@router.get("/")
def get_users(request: Request):
    _require_admin(request)
    return {"users": users.list_users()}


@router.post("/")
def create_user(payload: UserCreate, request: Request):
    _require_admin(request)
    try:
        created = users.create_user(payload.username, payload.password, payload.role)
    except ValueError as exc:
        if "esistente" in str(exc):
            raise ApiError(409, "user.exists", str(exc))
        raise ApiError(422, "validation.error", str(exc))
    return created


@router.patch("/{username}")
def update_user(username: str, payload: UserUpdate, request: Request):
    _require_admin(request)
    try:
        updated = users.update_user(
            username,
            password=payload.password,
            role=payload.role,
            disabled=payload.disabled,
        )
    except KeyError:
        raise ApiError(404, "user.not_found", "Utente non trovato")
    except ValueError as exc:
        raise ApiError(422, "validation.error", str(exc))
    return updated


@router.delete("/{username}")
def delete_user(username: str, request: Request):
    _require_admin(request)
    try:
        users.delete_user(username)
    except KeyError:
        raise ApiError(404, "user.not_found", "Utente non trovato")
    except ValueError as exc:
        raise ApiError(422, "validation.error", str(exc))
    return {"status": "deleted", "username": users.normalize_username(username)}
