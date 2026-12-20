"""Fase A del 15° ciclo: sicurezza, sessioni e produzione.

Copre A1–A7 di ROADMAP §15.7: header di sicurezza, docs chiusi in prod,
credenziali obbligatorie in produzione, users.json fail-closed, /auth/session
con identità verificata, revoca sessioni con auth_version, rate limit
IP+username con proxy fidati, CSRF su Origin/Sec-Fetch-Site e token.
"""

import json
import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest
from app import main, sessions, users
from app.config import settings
from app.main import _apply_security_headers, app
from app.security import client_ip
from fastapi.testclient import TestClient
from starlette.requests import Request
from starlette.responses import Response

PASSWORD = "correct horse battery staple"


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_root", tmp_path)
    monkeypatch.setattr(settings, "auth_mode", "password")
    monkeypatch.setattr(settings, "auth_username", "root")
    monkeypatch.setattr(settings, "auth_password", PASSWORD)
    monkeypatch.setattr(settings, "auth_password_hash", "")
    monkeypatch.setattr(settings, "api_key", "")
    monkeypatch.setattr(settings, "app_env", "development")
    monkeypatch.setattr(settings, "cors_origins", "")
    monkeypatch.setattr(settings, "trusted_proxies", "")
    monkeypatch.setattr(settings, "csrf_enabled", True)
    users.reset_cache()
    sessions.reset_state()
    yield tmp_path
    sessions.reset_state()
    users.reset_cache()


def login(client, username="root", password=PASSWORD):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def make_user(admin, username, password="password123", role="user"):
    res = admin.post("/api/users/", json={"username": username, "password": password, "role": role})
    assert res.status_code == 200, res.text
    return res.json()


# ---------------------------------------------------------------- A1


def test_security_headers_on_health_and_root(env):
    client = TestClient(app)
    for path in ("/api/health", "/"):
        res = client.get(path)
        assert res.headers["X-Content-Type-Options"] == "nosniff"
        assert res.headers["X-Frame-Options"] == "DENY"
        assert res.headers["Referrer-Policy"] == "no-referrer"
        assert "default-src 'self'" in res.headers["Content-Security-Policy"]
        assert res.headers["Cache-Control"] == "no-store"


def test_assets_are_immutable_and_hsts_only_in_prod(env, monkeypatch):
    req = Request({"type": "http", "method": "GET", "path": "/assets/app.js", "headers": []})

    res = Response()
    _apply_security_headers(req, res)
    assert res.headers["Cache-Control"] == "public, max-age=31536000, immutable"
    assert "Strict-Transport-Security" not in res.headers

    monkeypatch.setattr(settings, "app_env", "production")
    res = Response()
    _apply_security_headers(req, res)
    assert "Strict-Transport-Security" in res.headers


def test_docs_are_closed_in_production_only(env, monkeypatch):
    client = TestClient(app)
    assert client.get("/docs").status_code == 200

    monkeypatch.setattr(settings, "app_env", "production")
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404
    assert client.get("/redoc").status_code == 404


# ---------------------------------------------------------------- A2


def test_production_requires_credentials(env, monkeypatch):
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "api_key", "segreta")
    monkeypatch.setattr(settings, "cors_origins", "https://cfd.example.com")
    monkeypatch.setattr(settings, "auth_password", "")
    monkeypatch.setattr(settings, "auth_password_hash", "")

    with pytest.raises(RuntimeError, match="credenzial"):
        main.check_production_settings()


def test_production_with_credentials_starts(env, monkeypatch):
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "api_key", "segreta")
    monkeypatch.setattr(settings, "cors_origins", "https://cfd.example.com")

    main.check_production_settings()  # non solleva


# ---------------------------------------------------------------- A3


def test_corrupt_users_file_fails_closed_and_makes_backup(env, monkeypatch):
    monkeypatch.setattr(settings, "auth_mode", "auto")
    path = env / "users.json"
    path.write_text("{questo non e' json")

    with pytest.raises(users.UsersStoreError):
        users.has_any_user()
    backup = env / "users.json.corrupt"
    assert backup.exists()
    assert backup.read_text() == "{questo non e' json"

    # Una sessione valida non deve aprire l'app quando il file e' corrotto.
    path.write_text(json.dumps({"users": []}))
    users.reset_cache()
    admin = TestClient(app)
    assert login(admin, "root").status_code == 200
    path.write_text("{rotto")
    users.reset_cache()

    client = TestClient(app, raise_server_exceptions=False)
    client.cookies = admin.cookies
    assert client.get("/api/cases/").status_code == 500
    assert (env / "users.json.corrupt").exists()


# ---------------------------------------------------------------- A4


def test_session_endpoint_reports_disabled_user_as_not_authenticated(env):
    admin = TestClient(app)
    login(admin)
    make_user(admin, "alice")

    alice = TestClient(app)
    assert login(alice, "alice", "password123").status_code == 200
    assert alice.get("/api/auth/session").json()["authenticated"] is True

    admin.patch("/api/users/alice", json={"disabled": True})

    res = alice.get("/api/auth/session")
    assert res.status_code == 200
    body = res.json()
    assert body["authenticated"] is False
    assert body["username"] is None
    assert body["role"] is None
    assert alice.get("/api/cases/").status_code == 401


# ---------------------------------------------------------------- A5


def test_password_and_role_change_revoke_only_that_user(env):
    admin = TestClient(app)
    login(admin)
    make_user(admin, "alice")
    make_user(admin, "bob")

    alice = TestClient(app)
    bob = TestClient(app)
    assert login(alice, "alice", "password123").status_code == 200
    assert login(bob, "bob", "password123").status_code == 200
    assert alice.get("/api/cases/").status_code == 200

    # cambio password: la vecchia sessione di alice e' revocata, bob resta
    assert admin.patch("/api/users/alice", json={"password": "nuovapassword1"}).status_code == 200
    assert alice.get("/api/cases/").status_code == 401
    assert alice.get("/api/auth/session").json()["authenticated"] is False
    assert bob.get("/api/cases/").status_code == 200

    # nuovo login, poi cambio ruolo: di nuovo revocata
    assert login(alice, "alice", "nuovapassword1").status_code == 200
    assert alice.get("/api/cases/").status_code == 200
    assert admin.patch("/api/users/alice", json={"role": "admin"}).status_code == 200
    assert alice.get("/api/cases/").status_code == 401
    assert bob.get("/api/cases/").status_code == 200


# ---------------------------------------------------------------- A6


def test_rate_limit_other_user_and_ip_is_not_blocked(env):
    admin = TestClient(app)
    login(admin)
    make_user(admin, "alice")

    a = TestClient(app, client=("10.0.0.1", 1000))
    for _ in range(sessions.MAX_LOGIN_ATTEMPTS):
        assert login(a, "root", "bad").status_code == 401
    assert login(a, "root").status_code == 429

    b = TestClient(app, client=("10.0.0.2", 1000))
    assert login(b, "alice", "password123").status_code == 200


def test_rate_limit_sums_same_username_from_different_ips(env):
    first = TestClient(app, client=("10.0.0.10", 1000))
    second = TestClient(app, client=("10.0.0.11", 1000))
    half = sessions.MAX_LOGIN_ATTEMPTS // 2
    for _ in range(half):
        assert login(first, "root", "bad").status_code == 401
    for _ in range(sessions.MAX_LOGIN_ATTEMPTS - half):
        assert login(second, "root", "bad").status_code == 401

    # stesso username da un terzo IP: la chiave utente e' gia' al tetto
    third = TestClient(app, client=("10.0.0.12", 1000))
    blocked = login(third, "root")
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0


def test_trusted_proxy_uses_real_client_ip(env, monkeypatch):
    monkeypatch.setattr(settings, "trusted_proxies", "10.0.0.1")

    # Dietro il proxy fidato 10.0.0.1: X-Forwarded-For identifica il client.
    # Usernames diversi per colpire la sola chiave IP.
    proxy = TestClient(app, client=("10.0.0.1", 1000))
    for i in range(sessions.MAX_LOGIN_ATTEMPTS):
        res = proxy.post(
            "/api/auth/login",
            json={"username": f"ghost{i}", "password": "bad"},
            headers={"X-Forwarded-For": "203.0.113.5"},
        )
        assert res.status_code == 401
    blocked = proxy.post(
        "/api/auth/login",
        json={"username": "ghost-new", "password": "bad"},
        headers={"X-Forwarded-For": "203.0.113.5"},
    )
    assert blocked.status_code == 429

    # Stesso proxy, altro client reale: non bloccato.
    other = proxy.post(
        "/api/auth/login",
        json={"username": "ghost-new", "password": "bad"},
        headers={"X-Forwarded-For": "203.0.113.6"},
    )
    assert other.status_code == 401

    # Client che non passa dal proxy fidato: X-Forwarded-For viene ignorato.
    direct = TestClient(app, client=("198.51.100.7", 1000))
    for i in range(sessions.MAX_LOGIN_ATTEMPTS):
        direct.post(
            "/api/auth/login",
            json={"username": f"direct{i}", "password": "bad"},
            headers={"X-Forwarded-For": f"203.0.113.{100 + i}"},
        )
    res = direct.post(
        "/api/auth/login",
        json={"username": "direct-new", "password": "bad"},
        headers={"X-Forwarded-For": "203.0.113.99"},
    )
    assert res.status_code == 429
    assert (
        client_ip(
            Request(
                {
                    "type": "http",
                    "headers": [(b"x-forwarded-for", b"203.0.113.99")],
                    "client": ("198.51.100.7", 1),
                }
            )
        )
        == "198.51.100.7"
    )


# ---------------------------------------------------------------- A7


def test_csrf_blocks_cross_origin_and_allows_same_origin(env, monkeypatch):
    monkeypatch.setattr(settings, "api_key", "chiave")
    client = TestClient(app)
    headers = {"X-API-Key": "chiave"}
    payload = {"name": "Caso", "solver": "simpleFoam"}

    evil = client.post(
        "/api/cases/", json=payload, headers={**headers, "Origin": "http://evil.example"}
    )
    assert evil.status_code == 403

    same = client.post(
        "/api/cases/", json=payload, headers={**headers, "Origin": "http://testserver"}
    )
    assert same.status_code == 200

    cross_site = client.post(
        "/api/cases/",
        json=payload,
        headers={**headers, "Sec-Fetch-Site": "cross-site", "Origin": "http://evil.example"},
    )
    assert cross_site.status_code == 403

    evil_referer = client.post(
        "/api/cases/", json=payload, headers={**headers, "Referer": "http://evil.example/x"}
    )
    assert evil_referer.status_code == 403


def test_csrf_token_cookie_and_header_are_accepted(env):
    client = TestClient(app)
    assert login(client).status_code == 200
    token = client.cookies.get(sessions.CSRF_COOKIE)
    assert token

    res = client.post(
        "/api/auth/logout",
        headers={"Origin": "http://evil.example", "X-CSRF-Token": token},
    )
    assert res.status_code == 200

    # Senza header token la stessa richiesta cross-origin e' bloccata.
    assert login(client).status_code == 200
    assert (
        client.post("/api/auth/logout", headers={"Origin": "http://evil.example"}).status_code
        == 403
    )


def test_csrf_disabled_flag_allows_cross_origin(env, monkeypatch):
    monkeypatch.setattr(settings, "api_key", "chiave")
    monkeypatch.setattr(settings, "csrf_enabled", False)
    client = TestClient(app)
    res = client.post(
        "/api/cases/",
        json={"name": "Caso", "solver": "simpleFoam"},
        headers={"X-API-Key": "chiave", "Origin": "http://evil.example"},
    )
    assert res.status_code == 200
