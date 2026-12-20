"""Lock distribuito per caso basato su Redis (ROADMAP 1.4).

Il lock su file (`file_locking.py`, fcntl) protegge solo processi che
condividono lo stesso filesystem *e* lo stesso kernel: non vede un job
messo in coda ma non ancora partito, e non funziona se in futuro i worker
girano su host diversi con un volume di rete. Questo lock vive su Redis:

* acquisizione atomica con ``SET key token NX EX ttl``;
* TTL corto (default 120 s) rinnovato dal worker mentre lavora
  (``extend``): se il worker muore, il lock scade da solo in pochi
  minuti invece di restare bloccato per 24 ore;
* rilascio con uno script Lua che cancella la chiave solo se il token
  coincide (un worker lento non puo' rilasciare il lock di un altro).

Il nome della chiave e' ``lock:case:<case_id>``: lo stesso usato dal
backend (``backend/app/routers/jobs.py``) per rifiutare subito con 409 un
job su un caso occupato, senza aspettare che il worker lo scopra.
"""

from __future__ import annotations

import logging
import time
import uuid
from contextlib import contextmanager
from typing import Iterator

logger = logging.getLogger(__name__)

LOCK_PREFIX = "lock:case:"
DEFAULT_TTL_SECONDS = 120

_RELEASE_SCRIPT = """
if redis.call('get', KEYS[1]) == ARGV[1] then
    return redis.call('del', KEYS[1])
end
return 0
"""

_EXTEND_SCRIPT = """
if redis.call('get', KEYS[1]) == ARGV[1] then
    return redis.call('expire', KEYS[1], ARGV[2])
end
return 0
"""


class CaseBusyError(RuntimeError):
    """Il caso ha gia' un job in corso (mesh, run o comando)."""


def lock_key(case_id: str) -> str:
    return f"{LOCK_PREFIX}{case_id}"


class CaseLock:
    def __init__(self, client, case_id: str, ttl: int = DEFAULT_TTL_SECONDS):
        self.client = client
        self.case_id = case_id
        self.ttl = ttl
        self.token = uuid.uuid4().hex
        self.key = lock_key(case_id)
        self._last_extend = 0.0

    def acquire(self) -> None:
        if self.client.set(self.key, self.token, nx=True, ex=self.ttl):
            self._last_extend = time.monotonic()
            logger.info("[Case %s] lock Redis acquisito", self.case_id)
            return

        # Un job accodato dall'API lascia un marcatore "queued" su questa
        # chiave. Il worker che parte lo sostituisce col proprio token in
        # modo atomico, cosi' il caso resta occupato anche mentre il job era
        # in coda (e non fallisce per CaseBusyError).
        try:
            current = self.client.get(self.key)
        except Exception:
            current = None
        if current in (b"queued", "queued"):
            replaced = self.client.eval(
                "if redis.call('get', KEYS[1]) == ARGV[1] then "
                "redis.call('set', KEYS[1], ARGV[2], 'EX', ARGV[3]); "
                "return 1 else return 0 end",
                1,
                self.key,
                "queued",
                self.token,
                self.ttl,
            )
            if replaced:
                self._last_extend = time.monotonic()
                logger.info("[Case %s] lock Redis acquisito (da job in coda)", self.case_id)
                return

        raise CaseBusyError(
            f"Simulazione già in corso sul caso {self.case_id}: attendi che "
            "il job precedente termini o annullalo."
        )

    def extend(self, min_interval: float = 10.0) -> bool:
        """Rinnova il TTL. Chiamabile in un loop stretto: agisce al
        massimo ogni ``min_interval`` secondi."""
        now = time.monotonic()
        if now - self._last_extend < min_interval:
            return True
        self._last_extend = now
        return bool(self.client.eval(_EXTEND_SCRIPT, 1, self.key, self.token, self.ttl))

    def release(self) -> None:
        try:
            self.client.eval(_RELEASE_SCRIPT, 1, self.key, self.token)
            logger.info("[Case %s] lock Redis rilasciato", self.case_id)
        except Exception as exc:  # il rilascio non deve mascherare l'errore del job
            logger.warning("[Case %s] rilascio lock fallito: %s", self.case_id, exc)


@contextmanager
def case_lock(client, case_id: str, ttl: int = DEFAULT_TTL_SECONDS) -> Iterator[CaseLock]:
    lock = CaseLock(client, case_id, ttl)
    lock.acquire()
    try:
        yield lock
    finally:
        lock.release()


def is_locked(client, case_id: str) -> bool:
    return bool(client.exists(lock_key(case_id)))
