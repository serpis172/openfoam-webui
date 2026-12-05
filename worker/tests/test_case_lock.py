"""Lock distribuito Redis (ROADMAP 1.4). Usa fakeredis (con Lua via lupa):
nessun Redis reale necessario."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import fakeredis
import pytest

from case_lock import CaseBusyError, CaseLock, case_lock, is_locked, lock_key


@pytest.fixture
def client():
    return fakeredis.FakeRedis()


def test_acquire_and_release(client):
    with case_lock(client, "case123456"):
        assert is_locked(client, "case123456")
    assert not is_locked(client, "case123456")


def test_second_acquire_is_rejected_with_clear_message(client):
    with case_lock(client, "case123456"):
        with pytest.raises(CaseBusyError, match="già in corso"):
            CaseLock(client, "case123456").acquire()


def test_different_cases_do_not_block_each_other(client):
    with case_lock(client, "case111111"):
        with case_lock(client, "case222222"):
            assert is_locked(client, "case111111") and is_locked(client, "case222222")


def test_release_only_removes_own_token(client):
    first = CaseLock(client, "case123456")
    first.acquire()
    client.delete(lock_key("case123456"))  # scaduto/rubato
    second = CaseLock(client, "case123456")
    second.acquire()

    first.release()  # il vecchio proprietario non deve toccare il lock nuovo
    assert is_locked(client, "case123456")
    second.release()
    assert not is_locked(client, "case123456")


def test_extend_refreshes_ttl_only_for_owner(client):
    lock = CaseLock(client, "case123456", ttl=30)
    lock.acquire()
    client.expire(lock.key, 5)
    assert lock.extend(min_interval=0)
    assert client.ttl(lock.key) > 5

    client.set(lock.key, "altro-token")
    assert not lock.extend(min_interval=0)


def test_lock_released_when_body_raises(client):
    with pytest.raises(ValueError):
        with case_lock(client, "case123456"):
            raise ValueError("boom")
    assert not is_locked(client, "case123456")
