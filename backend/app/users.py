"""Account utenti locali con ruoli (admin/user).

Gli utenti vivono in ``DATA_ROOT/users.json`` (scrittura atomica, lock in
memoria). Le password usano lo stesso hash scrypt delle sessioni. L'account
storico ``AUTH_USERNAME``/``AUTH_PASSWORD`` resta valido come admin di
bootstrap quando non esiste ancora nessun utente nel file: un deploy
esistente continua a funzionare senza migrazione.
"""

from __future__ import annotations

import json
import logging
import re
import threading
from datetime import datetime, timezone

from app.config import settings
from app.fsutil import write_text_atomic

USERNAME_RE = re.compile(r"^[a-z0-9_.-]{2,64}$")
ROLES = {"admin", "user"}
MIN_PASSWORD_LENGTH = 8
_lock = threading.RLock()


class UsersStoreError(RuntimeError):
    """users.json illeggibile o corrotto: si fallisce chiusi, mai lista vuota."""


# Ultimo file corrotto per cui e' gia' stato scritto il backup, per non
# riscrivere il backup a ogni richiesta.
_corrupt_backup_stamp: tuple | None = None

# Cache del file utenti: identita' della sessione e controllo admin leggono
# users.json a ogni richiesta autenticata. Si rilegge solo se il file cambia
# (mtime/size/inode) o dopo una scrittura del modulo.
_users_cache: tuple | None = None


def normalize_username(username: str) -> str:
    return (username or "").strip().lower()


def _path():
    return settings.data_root / "users.json"


def reset_cache() -> None:
    global _users_cache, _corrupt_backup_stamp
    with _lock:
        _users_cache = None
        _corrupt_backup_stamp = None


def _backup_corrupt(path, stamp) -> None:
    """Copia il file corrotto in users.json.corrupt (una volta per stato)."""
    global _corrupt_backup_stamp
    if _corrupt_backup_stamp == stamp:
        return
    target = path.with_name(path.name + ".corrupt")
    try:
        target.write_bytes(path.read_bytes())
        _corrupt_backup_stamp = stamp
    except OSError as exc:
        logging.error("Impossibile salvare il backup di %s: %s", path, exc)


def _corrupt(path, stamp, why: str):
    _backup_corrupt(path, stamp)
    logging.error("users.json corrotto (%s): %s", why, path)
    raise UsersStoreError(f"users.json corrotto: {why}")


def _load() -> list[dict]:
    global _users_cache
    path = _path()
    try:
        stat = path.stat()
    except OSError:
        _users_cache = None
        return []

    stamp = (stat.st_ino, stat.st_mtime_ns, stat.st_size)
    if _users_cache is not None and _users_cache[0] == path and _users_cache[1] == stamp:
        return [dict(user) for user in _users_cache[2]]
    try:
        text = path.read_text()
    except OSError as exc:
        _corrupt(path, stamp, f"lettura fallita: {exc}")
    try:
        raw = json.loads(text)
    except json.JSONDecodeError as exc:
        _corrupt(path, stamp, f"JSON non valido: {exc}")
    users = raw.get("users") if isinstance(raw, dict) else raw
    if not isinstance(users, list):
        _corrupt(path, stamp, "campo 'users' mancante o non lista")
    _users_cache = (path, stamp, [dict(u) for u in users if isinstance(u, dict)])
    return [dict(user) for user in _users_cache[2]]


def _save(users: list[dict]) -> None:
    global _users_cache
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    write_text_atomic(path, json.dumps({"users": users}, indent=2))
    try:
        stat = path.stat()
        _users_cache = (path, (stat.st_ino, stat.st_mtime_ns, stat.st_size), [dict(u) for u in users])
    except OSError:
        _users_cache = None


def public_user(user: dict) -> dict:
    return {
        "username": user.get("username"),
        "role": user.get("role", "user"),
        "disabled": bool(user.get("disabled", False)),
        "auth_version": int(user.get("auth_version", 0) or 0),
        "created_at": user.get("created_at", ""),
    }


def auth_version_for(username: str) -> int:
    """Versione di autenticazione dell'utente (0 per account bootstrap)."""
    record = get_user(username)
    if record is None:
        return 0
    return int(record.get("auth_version", 0) or 0)


def list_users() -> list[dict]:
    with _lock:
        return [public_user(u) for u in _load()]


def user_directory() -> list[dict]:
    """Elenco minimo degli utenti attivi per la condivisione dei casi."""
    with _lock:
        return [
            {"username": u.get("username"), "role": u.get("role", "user")}
            for u in _load()
            if not u.get("disabled")
        ]


def get_user(username: str) -> dict | None:
    name = normalize_username(username)
    with _lock:
        for user in _load():
            if normalize_username(user.get("username", "")) == name:
                return dict(user)
    return None


def has_any_user() -> bool:
    with _lock:
        return len(_load()) > 0


def has_any_enabled_user() -> bool:
    with _lock:
        return any(not u.get("disabled", False) for u in _load())


def _bootstrap_admin_count(users: list[dict]) -> int:
    """L'account di bootstrap conta come admin attivo solo se non esiste un
    utente locale con lo stesso nome (che lo oscurerebbe, anche se disattivato)."""
    try:
        from app import sessions

        if not sessions._configured_password_hash():
            return 0
    except Exception:
        return 0
    bootstrap_name = normalize_username(settings.auth_username)
    if any(normalize_username(u.get("username", "")) == bootstrap_name for u in users):
        return 0
    return 1


def count_enabled_admins() -> int:
    with _lock:
        users = _load()
        return sum(
            1
            for u in users
            if u.get("role", "user") == "admin" and not u.get("disabled", False)
        ) + _bootstrap_admin_count(users)


def validate_new_password(password: str) -> None:
    if not password or len(password) < MIN_PASSWORD_LENGTH:
        raise ValueError(
            f"La password deve avere almeno {MIN_PASSWORD_LENGTH} caratteri"
        )


def create_user(username: str, password: str, role: str = "user") -> dict:
    name = normalize_username(username)
    if not USERNAME_RE.match(name):
        raise ValueError(
            "Nome utente non valido: 2-64 caratteri tra a-z, 0-9, punto, trattino e underscore"
        )
    if role not in ROLES:
        raise ValueError(f"Ruolo non valido: {role!r}")
    validate_new_password(password)

    from app import sessions

    with _lock:
        users = _load()
        if any(normalize_username(u.get("username", "")) == name for u in users):
            raise ValueError("Utente già esistente")
        record = {
            "username": name,
            "password_hash": sessions.hash_password(password),
            "role": role,
            "disabled": False,
            "auth_version": 0,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        users.append(record)
        _save(users)
        return public_user(record)


def update_user(
    username: str,
    *,
    password: str | None = None,
    role: str | None = None,
    disabled: bool | None = None,
) -> dict:
    name = normalize_username(username)
    from app import sessions

    with _lock:
        users = _load()
        target = next((u for u in users if normalize_username(u.get("username", "")) == name), None)
        if target is None:
            raise KeyError(username)

        revoke = False
        if role is not None:
            if role not in ROLES:
                raise ValueError(f"Ruolo non valido: {role!r}")
            if target.get("role", "user") != role:
                revoke = True
            target["role"] = role
        if disabled is not None:
            if bool(target.get("disabled", False)) != bool(disabled):
                revoke = True
            target["disabled"] = bool(disabled)
        if password is not None:
            validate_new_password(password)
            target["password_hash"] = sessions.hash_password(password)
            revoke = True
        if revoke:
            # Cambio password/ruolo/stato: tutte le sessioni aperte decadono.
            target["auth_version"] = int(target.get("auth_version", 0) or 0) + 1

        # Il controllo va fatto sullo stato appena modificato in memoria,
        # non rileggendo il file (che ha ancora il vecchio stato), e deve
        # coprire anche la declassazione a user, non solo disabled=True.
        enabled_admins = sum(
            1
            for u in users
            if u.get("role", "user") == "admin" and not u.get("disabled", False)
        ) + _bootstrap_admin_count(users)
        if enabled_admins == 0:
            # non lasciare il sistema senza nessun admin attivo
            raise ValueError("Deve restare almeno un amministratore attivo")

        _save(users)
        return public_user(target)


def delete_user(username: str) -> None:
    name = normalize_username(username)
    with _lock:
        users = _load()
        target = next((u for u in users if normalize_username(u.get("username", "")) == name), None)
        if target is None:
            raise KeyError(username)
        if target.get("role", "user") == "admin" and not target.get("disabled", False):
            remaining = [u for u in users if normalize_username(u.get("username", "")) != name]
            enabled_after = sum(
                1
                for u in remaining
                if u.get("role", "user") == "admin" and not u.get("disabled", False)
            ) + _bootstrap_admin_count(remaining)
            if enabled_after == 0:
                raise ValueError("Deve restare almeno un amministratore attivo")
        users = [u for u in users if normalize_username(u.get("username", "")) != name]
        _save(users)


def authenticate_user(username: str, password: str) -> str | None:
    """Restituisce lo username canonico se le credenziali sono valide."""

    from app import sessions

    name = normalize_username(username)
    user = get_user(name)
    if user is not None:
        if user.get("disabled", False):
            return None
        if sessions.verify_password(password or "", user.get("password_hash", "")):
            return name
        return None

    # Fallback: account di bootstrap da AUTH_USERNAME/AUTH_PASSWORD.
    stored = sessions._configured_password_hash()
    if not stored:
        return None
    env_user = normalize_username(settings.auth_username)
    user_ok = name == env_user
    password_ok = sessions.verify_password(password or "", stored)
    return env_user if (user_ok and password_ok) else None
