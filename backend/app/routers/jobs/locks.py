"""Lock Redis del caso e prenotazione della coda (split di state.py)."""

import uuid
from contextlib import contextmanager

import redis

from app.errors import ApiError

from .state import (
    LOCK_PREFIX,
    QUEUED_JOB_CASE_PREFIX,
    QUEUED_JOB_ID_PREFIX,
    QUEUED_JOB_LOCK_TTL_SECONDS,
    _client,
)

API_LOCK_TTL_SECONDS = 60

_RELEASE_LOCK_SCRIPT = """
if redis.call('get', KEYS[1]) == ARGV[1] then
    return redis.call('del', KEYS[1])
end
return 0
"""


class CaseWriteLock:
    """Handle del lock del caso tenuto dall'API durante una scrittura."""

    def __init__(self, client, key: str, token: str, ttl: int):
        self._client = client
        self._key = key
        self._token = token
        self._ttl = ttl

    def refresh(self) -> None:
        try:
            self._client.expire(self._key, self._ttl)
        except redis.RedisError:
            pass

    def release(self) -> None:
        try:
            self._client.eval(_RELEASE_LOCK_SCRIPT, 1, self._key, self._token)
        except redis.RedisError:
            pass


class _NoLock:
    """Sostituto quando Redis non e' raggiungibile: niente da rilasciare."""

    def refresh(self) -> None:
        pass

    def release(self) -> None:
        pass


@contextmanager
def case_write_lock(case_id: str, ttl: int = API_LOCK_TTL_SECONDS):
    """Tiene il lock Redis del caso per tutta una scrittura dell'API."""
    client = _client()
    key = f"{LOCK_PREFIX}{case_id}"
    token = uuid.uuid4().hex

    try:
        acquired = client.set(key, token, nx=True, ex=ttl)
    except redis.RedisError:
        yield _NoLock()
        return

    if not acquired:
        raise ApiError(409, "case.busy", "Simulazione già in corso su questo caso")

    lock = CaseWriteLock(client, key, token, ttl)
    try:
        yield lock
    finally:
        lock.release()


class _QueuedJobReservation:
    """Prenotazione del caso per un job accodato (worker non ancora partito)."""

    def __init__(self, client, lock_key: str, case_id: str):
        self._client = client
        self._lock_key = lock_key
        self._case_id = case_id
        self.kept = False

    def keep(self, job_id: str) -> None:
        self.kept = True
        try:
            self._client.set(
                f"{QUEUED_JOB_CASE_PREFIX}{self._case_id}",
                job_id,
                ex=QUEUED_JOB_LOCK_TTL_SECONDS,
            )
            self._client.set(
                f"{QUEUED_JOB_ID_PREFIX}{job_id}",
                self._case_id,
                ex=QUEUED_JOB_LOCK_TTL_SECONDS,
            )
        except redis.RedisError:
            pass

    def release(self) -> None:
        try:
            self._client.eval(_RELEASE_LOCK_SCRIPT, 1, self._lock_key, "queued")
            self._client.delete(f"{QUEUED_JOB_CASE_PREFIX}{self._case_id}")
        except redis.RedisError:
            pass


class _NoopQueuedReservation:
    kept = True

    def keep(self, job_id: str) -> None:
        pass

    def release(self) -> None:
        pass


@contextmanager
def queued_case_reservation(case_id: str):
    """Prenota il caso per tutta la permanenza del job in coda."""
    client = _client()
    lock_key = f"{LOCK_PREFIX}{case_id}"
    try:
        acquired = client.set(
            lock_key, "queued", nx=True, ex=QUEUED_JOB_LOCK_TTL_SECONDS
        )
    except redis.RedisError:
        yield _NoopQueuedReservation()
        return

    if not acquired:
        raise ApiError(409, "case.busy", "Simulazione già in corso su questo caso")

    reservation = _QueuedJobReservation(client, lock_key, case_id)
    try:
        yield reservation
    except BaseException:
        if not reservation.kept:
            reservation.release()
        raise


def release_queued_job_marker(job_id: str) -> str | None:
    """Rilascia il marcatore "queued" solo se appartiene a ``job_id``."""
    try:
        client = _client()
        raw_case = client.get(f"{QUEUED_JOB_ID_PREFIX}{job_id}")
        if not raw_case:
            return None
        case_id = raw_case.decode() if isinstance(raw_case, bytes) else str(raw_case)
        owner = client.get(f"{QUEUED_JOB_CASE_PREFIX}{case_id}")
        owner = owner.decode() if isinstance(owner, bytes) else owner
        released = False
        if owner == job_id:
            released = bool(
                client.eval(_RELEASE_LOCK_SCRIPT, 1, f"{LOCK_PREFIX}{case_id}", "queued")
            )
            client.delete(f"{QUEUED_JOB_CASE_PREFIX}{case_id}")
        client.delete(f"{QUEUED_JOB_ID_PREFIX}{job_id}")
        return case_id if released else None
    except redis.RedisError:
        return None


