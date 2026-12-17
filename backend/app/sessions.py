"""Sessioni server-side per l'autenticazione a password.

Perche' sessioni e non JWT: una sessione in Redis si revoca davvero. Con un
token firmato il logout e' solo un'illusione lato client (il token resta
valido fino alla scadenza), e non c'e' modo di buttare fuori un utente che
ha perso il portatile. Qui il logout cancella la chiave e la sessione muore
subito.

Storage: Redis quando raggiungibile (cosi' piu' processi uvicorn vedono la
stessa sessione), altrimenti un dizionario in memoria che basta per sviluppo
e test a singolo processo. Il fallback non e' silenzioso: `store_kind()`
dice quale dei due sta usando, e l'endpoint /api/auth/mode lo espone.

Password: `hashlib.scrypt` della standard library, nessuna dipendenza nuova.
Il formato salvato e' `scrypt$<n>$<r>$<p>$<salt_hex>$<digest_hex>`.
"""

import hashlib
import hmac
import json
import secrets
import threading
import time
from functools import lru_cache

import redis

from app.config import settings

SESSION_COOKIE = "ofweb_session"
SESSION_PREFIX = "ofweb:session:"
ATTEMPTS_PREFIX = "ofweb:login-attempts:"

# n=2^14, r=8, p=1: ~16 MiB e decine di ms per verifica, il default
# consigliato per scrypt interattivo.
_SCRYPT_N = 2**14
_SCRYPT_R = 8
_SCRYPT_P = 1

# Fallback in memoria: token -> (expires_at, record)
_memory_sessions: dict[str, tuple[float, dict]] = {}
_memory_attempts: dict[str, list[float]] = {}

MAX_LOGIN_ATTEMPTS = 10
LOGIN_ATTEMPT_WINDOW_SECONDS = 300

# Un solo client (e pool) per processo e un PING con cache breve: prima ogni
# richiesta autenticata creava un client e faceva PING a Redis. Il PING resta
# periodico per accorgersi di un Redis caduto o tornato, ma non costa un
# round trip a ogni sessione/rate limit.
REDIS_PING_CACHE_SECONDS = 5.0
_redis_lock = threading.RLock()
_redis_client = None
_redis_client_url: str | None = None
_redis_available = False
_redis_checked_at = 0.0


def redis_client():
    global _redis_client, _redis_client_url, _redis_available, _redis_checked_at
    url = settings.redis_url
    with _redis_lock:
        if _redis_client is None or _redis_client_url != url:
            if _redis_client is not None:
                try:
                    _redis_client.close()
                except Exception:
                    pass
            _redis_client = redis.Redis.from_url(
                url,
                socket_connect_timeout=1,
                socket_timeout=1,
            )
            _redis_client_url = url
            _redis_available = False
            _redis_checked_at = 0.0
        return _redis_client


def _redis_or_none():
    global _redis_available, _redis_checked_at
    with _redis_lock:
        client = redis_client()
        now = time.monotonic()
        if (
            _redis_checked_at
            and now - _redis_checked_at < REDIS_PING_CACHE_SECONDS
        ):
            return client if _redis_available else None
        try:
            client.ping()
            _redis_available = True
        except Exception:
            _redis_available = False
        _redis_checked_at = now
        return client if _redis_available else None


def store_kind() -> str:
    return "redis" if _redis_or_none() is not None else "memory"


def auth_enabled() -> bool:
    """True quando l'accesso richiede una sessione.

    `auth_mode=auto` (default) attiva l'autenticazione appena esiste una
    password configurata: chi ha gia' `AUTH_PASSWORD` nel .env la trova
    attiva senza altre modifiche, chi non l'ha non si ritrova chiuso fuori
    dal proprio servizio dopo un aggiornamento.
    """

    mode = (settings.auth_mode or "auto").strip().lower()

    if mode == "off":
        return False
    if mode == "password":
        return True

    from app import users

    return bool(settings.auth_password or settings.auth_password_hash or users.has_any_user())


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=32,
    )
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    if not password or not stored:
        return False

    try:
        algo, n, r, p, salt_hex, digest_hex = stored.split("$")
    except ValueError:
        return False

    if algo != "scrypt":
        return False

    try:
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
        digest = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=int(n),
            r=int(r),
            p=int(p),
            dklen=len(expected),
        )
    except (ValueError, TypeError):
        return False

    return hmac.compare_digest(digest, expected)


@lru_cache(maxsize=1)
def _configured_password_hash() -> str | None:
    # Calcolato una volta sola: scrypt e' volutamente lento, non va rifatto
    # a ogni tentativo di login.
    if settings.auth_password_hash:
        return settings.auth_password_hash
    if settings.auth_password:
        return hash_password(settings.auth_password)
    return None


def has_credentials() -> bool:
    """True se una password (in chiaro o hash) e' configurata.

    Distinto da auth_enabled(): `auth_mode=password` senza password rende
    l'accesso richiesto ma impossibile. In quel caso /login deve dire
    "non configurato" (409), non "credenziali errate" (401) - altrimenti
    chi installa il servizio cerca l'errore nel posto sbagliato.
    """

    from app import users

    return _configured_password_hash() is not None or users.has_any_enabled_user()


def authenticate_user(username: str, password: str) -> str | None:
    """Username canonico se le credenziali sono valide, altrimenti None.

    Controlla prima gli utenti in ``users.json`` e poi l'account di
    bootstrap da ``AUTH_USERNAME``/``AUTH_PASSWORD`` (compatibilità con i
    deploy esistenti).
    """

    from app import users

    return users.authenticate_user(username, password)


def authenticate(username: str, password: str) -> bool:
    return authenticate_user(username, password) is not None


def role_for(username: str | None) -> str:
    if not username:
        return "user"

    from app import users

    record = users.get_user(username)
    if record is not None:
        return record.get("role", "user")
    if username.strip().lower() == (settings.auth_username or "").strip().lower():
        return "admin"
    return "user"


def create_session(username: str) -> dict:
    token = secrets.token_urlsafe(32)
    ttl = max(60, int(settings.session_ttl_hours * 3600))
    now = int(time.time())
    record = {
        "username": username,
        "created_at": now,
        "expires_at": now + ttl,
    }

    client = _redis_or_none()
    if client is not None:
        try:
            client.setex(SESSION_PREFIX + token, ttl, json.dumps(record))
            return {"token": token, "ttl": ttl, **record}
        except Exception:
            pass  # Redis cade a meta': si continua in memoria

    _memory_sessions[token] = (time.time() + ttl, record)
    return {"token": token, "ttl": ttl, **record}


def get_session(token: str | None) -> dict | None:
    if not token:
        return None

    client = _redis_or_none()
    if client is not None:
        try:
            raw = client.get(SESSION_PREFIX + token)
            if raw:
                return json.loads(raw)
        except Exception:
            pass

    entry = _memory_sessions.get(token)
    if not entry:
        return None

    expires_at, record = entry
    if expires_at < time.time():
        _memory_sessions.pop(token, None)
        return None

    return record


def delete_session(token: str | None) -> None:
    if not token:
        return

    client = _redis_or_none()
    if client is not None:
        try:
            client.delete(SESSION_PREFIX + token)
        except Exception:
            pass

    _memory_sessions.pop(token, None)


def too_many_attempts(client_key: str) -> bool:
    """Rate limit semplice per IP: 10 tentativi ogni 5 minuti.

    Senza, una password anche decente e' attaccabile a dizionario via HTTP
    in pochi minuti. Non e' un WAF, e' il minimo per non regalare la
    forza bruta.
    """

    now = time.time()
    cutoff = now - LOGIN_ATTEMPT_WINDOW_SECONDS

    client = _redis_or_none()
    if client is not None:
        try:
            key = ATTEMPTS_PREFIX + client_key
            pipe = client.pipeline()
            pipe.zremrangebyscore(key, 0, cutoff)
            pipe.zcard(key)
            _, count = pipe.execute()
            return int(count) >= MAX_LOGIN_ATTEMPTS
        except Exception:
            pass

    attempts = [t for t in _memory_attempts.get(client_key, []) if t >= cutoff]
    _memory_attempts[client_key] = attempts
    return len(attempts) >= MAX_LOGIN_ATTEMPTS


def register_failed_attempt(client_key: str) -> None:
    now = time.time()

    client = _redis_or_none()
    if client is not None:
        try:
            key = ATTEMPTS_PREFIX + client_key
            pipe = client.pipeline()
            pipe.zadd(key, {f"{now}-{secrets.token_hex(4)}": now})
            pipe.expire(key, LOGIN_ATTEMPT_WINDOW_SECONDS)
            pipe.execute()
            return
        except Exception:
            pass

    _memory_attempts.setdefault(client_key, []).append(now)


def reset_attempts(client_key: str) -> None:
    client = _redis_or_none()
    if client is not None:
        try:
            client.delete(ATTEMPTS_PREFIX + client_key)
        except Exception:
            pass

    _memory_attempts.pop(client_key, None)


def reset_state() -> None:
    """Svuota sessioni e tentativi in memoria. Usato dai test."""

    global _redis_available, _redis_checked_at
    _memory_sessions.clear()
    _memory_attempts.clear()
    _configured_password_hash.cache_clear()
    with _redis_lock:
        _redis_available = False
        _redis_checked_at = 0.0
