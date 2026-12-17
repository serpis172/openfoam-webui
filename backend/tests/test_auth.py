"""Autenticazione a sessioni: login, cookie, logout, rate limit."""

import pytest
from app import sessions
from app.config import settings
from app.main import app
from fastapi.testclient import TestClient

PASSWORD = "correct horse battery staple"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(settings, "auth_mode", "password")
    monkeypatch.setattr(settings, "auth_username", "tester")
    monkeypatch.setattr(settings, "auth_password", PASSWORD)
    monkeypatch.setattr(settings, "auth_password_hash", "")
    monkeypatch.setattr(settings, "api_key", "")
    sessions.reset_state()
    yield TestClient(app)
    sessions.reset_state()


def test_mode_says_auth_is_required(client):
    response = client.get("/api/auth/mode")

    assert response.status_code == 200
    assert response.json()["required"] is True
    assert response.json()["username"] == "tester"


def test_protected_endpoint_is_401_without_session(client):
    response = client.get("/api/files/abcdef/list")

    assert response.status_code == 401
    assert "Autenticazione" in response.json()["detail"]


def test_login_sets_cookie_and_unlocks_api(client):
    login = client.post(
        "/api/auth/login",
        json={"username": "tester", "password": PASSWORD},
    )

    assert login.status_code == 200
    assert sessions.SESSION_COOKIE in login.cookies

    # Stesso client: il cookie viene rimandato automaticamente.
    unlocked = client.get("/api/files/abcdef/list")

    # 400 (case_id non valido) e non 401: la richiesta e' passata.
    assert unlocked.status_code != 401


def test_session_endpoint_reports_the_user(client):
    client.post("/api/auth/login", json={"username": "tester", "password": PASSWORD})

    session = client.get("/api/auth/session").json()

    assert session["authenticated"] is True
    assert session["username"] == "tester"
    assert session["required"] is True


def test_logout_revokes_the_session(client):
    client.post("/api/auth/login", json={"username": "tester", "password": PASSWORD})
    assert client.get("/api/auth/session").json()["authenticated"] is True

    client.post("/api/auth/logout")

    assert client.get("/api/auth/session").json()["authenticated"] is False
    assert client.get("/api/files/abcdef/list").status_code == 401


def test_wrong_password_is_rejected_without_telling_which_field(client):
    response = client.post(
        "/api/auth/login",
        json={"username": "tester", "password": "nope"},
    )

    assert response.status_code == 401
    assert response.json()["detail"] == "Utente o password non corretti"

    wrong_user = client.post(
        "/api/auth/login",
        json={"username": "someone-else", "password": PASSWORD},
    )

    assert wrong_user.status_code == 401
    assert wrong_user.json()["detail"] == "Utente o password non corretti"


def test_login_is_rate_limited(client):
    for _ in range(sessions.MAX_LOGIN_ATTEMPTS):
        client.post("/api/auth/login", json={"username": "tester", "password": "bad"})

    blocked = client.post(
        "/api/auth/login",
        json={"username": "tester", "password": PASSWORD},
    )

    assert blocked.status_code == 429


def test_login_reports_missing_configuration(monkeypatch):
    monkeypatch.setattr(settings, "auth_mode", "password")
    monkeypatch.setattr(settings, "api_key", "")
    monkeypatch.setattr(settings, "auth_password", "")
    monkeypatch.setattr(settings, "auth_password_hash", "")
    sessions.reset_state()

    response = TestClient(app).post(
        "/api/auth/login",
        json={"username": "admin", "password": "whatever"},
    )

    assert response.status_code == 409
    assert "AUTH_PASSWORD" in response.json()["detail"]


def test_password_hash_roundtrip_uses_scrypt():
    stored = sessions.hash_password("s3cret")

    assert stored.startswith("scrypt$")
    assert sessions.verify_password("s3cret", stored) is True
    assert sessions.verify_password("wrong", stored) is False
    assert sessions.verify_password("s3cret", "garbage") is False


def test_auto_mode_enables_auth_only_when_a_password_exists(monkeypatch):
    monkeypatch.setattr(settings, "auth_mode", "auto")
    monkeypatch.setattr(settings, "auth_password", "")
    monkeypatch.setattr(settings, "auth_password_hash", "")
    sessions.reset_state()

    assert sessions.auth_enabled() is False

    monkeypatch.setattr(settings, "auth_password", "x")
    sessions.reset_state()

    assert sessions.auth_enabled() is True


def test_redis_ping_is_cached_between_operations(monkeypatch):
    import fakeredis

    fake = fakeredis.FakeRedis()
    calls = {"ping": 0}
    original_ping = fake.ping

    def counting_ping(*args, **kwargs):
        calls["ping"] += 1
        return original_ping(*args, **kwargs)

    fake.ping = counting_ping
    monkeypatch.setattr(sessions, "redis_client", lambda: fake)
    sessions.reset_state()
    try:
        for _ in range(20):
            token = sessions.create_session("tester")["token"]
            assert sessions.get_session(token)["username"] == "tester"
            sessions.too_many_attempts("1.2.3.4")
            sessions.delete_session(token)
    finally:
        sessions.reset_state()

    assert calls["ping"] == 1
