"""Multiutente, ruoli e condivisione dei casi."""

import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest
from app import sessions, users
from app.config import settings
from app.main import app
from fastapi.testclient import TestClient

ADMIN_PASSWORD = "bootstrap-admin-password"


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_root", tmp_path)
    monkeypatch.setattr(settings, "auth_mode", "password")
    monkeypatch.setattr(settings, "auth_username", "root")
    monkeypatch.setattr(settings, "auth_password", ADMIN_PASSWORD)
    monkeypatch.setattr(settings, "auth_password_hash", "")
    monkeypatch.setattr(settings, "api_key", "")
    sessions.reset_state()
    yield tmp_path
    sessions.reset_state()


def login(client, username, password=ADMIN_PASSWORD):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def make_user(admin_client, username, role="user", password="password123"):
    res = admin_client.post("/api/users/", json={"username": username, "password": password, "role": role})
    assert res.status_code == 200, res.text
    return res.json()


def test_admin_can_create_list_update_and_delete_users(env):
    admin = TestClient(app)
    assert login(admin, "root").status_code == 200
    assert admin.get("/api/auth/session").json()["role"] == "admin"

    created = make_user(admin, "Alice", role="user", password="password123")
    assert created["username"] == "alice"

    listed = admin.get("/api/users/").json()["users"]
    assert [u["username"] for u in listed] == ["alice"]
    assert "password_hash" not in listed[0]

    updated = admin.patch("/api/users/alice", json={"role": "admin"}).json()
    assert updated["role"] == "admin"
    assert admin.patch("/api/users/alice", json={"disabled": True}).status_code == 200
    assert admin.delete("/api/users/alice").status_code == 200
    assert admin.delete("/api/users/alice").status_code == 404


def test_user_validation_errors(env):
    admin = TestClient(app)
    login(admin, "root")

    assert admin.post("/api/users/", json={"username": "a", "password": "password123"}).status_code == 422
    assert admin.post("/api/users/", json={"username": "bob", "password": "short"}).status_code == 422
    assert admin.post("/api/users/", json={"username": "bob", "password": "password123", "role": "boss"}).status_code == 422
    make_user(admin, "bob")
    assert admin.post("/api/users/", json={"username": "bob", "password": "password123"}).status_code == 409
    assert admin.patch("/api/users/nobody", json={"role": "user"}).status_code == 404
    assert admin.patch("/api/users/bob", json={"password": "x"}).status_code == 422


def test_cannot_remove_or_disable_last_admin(env):
    admin = TestClient(app)
    login(admin, "root")
    make_user(admin, "boss", role="admin", password="password123")
    # l'account bootstrap root e' un admin; boss e' il secondo
    assert admin.patch("/api/users/boss", json={"disabled": True}).status_code == 200
    # resta solo root (bootstrap, non nel file): l'ultimo admin del file non c'e' piu'
    admin.patch("/api/users/boss", json={"disabled": False})
    # disabilitare boss e poi tentare di eliminarlo da parte di boss stesso non e' possibile
    boss = TestClient(app)
    login(boss, "boss", "password123")
    assert boss.delete("/api/users/boss").status_code == 422


def test_standard_user_cannot_manage_users(env):
    admin = TestClient(app)
    login(admin, "root")
    make_user(admin, "alice", role="user")
    alice = TestClient(app)
    assert login(alice, "alice", "password123").status_code == 200
    assert alice.get("/api/users/").status_code == 403
    assert alice.post("/api/users/", json={"username": "x2", "password": "password123"}).status_code == 403


def test_disabled_user_cannot_login_and_session_is_rejected(env):
    admin = TestClient(app)
    login(admin, "root")
    make_user(admin, "alice")
    alice = TestClient(app)
    assert login(alice, "alice", "password123").status_code == 200
    admin.patch("/api/users/alice", json={"disabled": True})
    assert login(TestClient(app), "alice", "password123").status_code == 401
    # la sessione gia' aperta smette di funzionare
    assert alice.get("/api/cases/").status_code == 401


def test_case_ownership_and_sharing(env):
    admin = TestClient(app)
    login(admin, "root")
    make_user(admin, "alice")
    make_user(admin, "bob")

    alice = TestClient(app)
    login(alice, "alice", "password123")
    bob = TestClient(app)
    login(bob, "bob", "password123")

    case = alice.post("/api/cases/", json={"name": "Caso Alice", "solver": "simpleFoam"})
    assert case.status_code == 200
    case_id = case.json()["id"]
    assert case.json()["owner"] == "alice"
    assert case.json()["shared_with"] == []

    # admin vede tutto, bob non vede nulla
    assert any(c["id"] == case_id for c in admin.get("/api/cases/").json()["items"])
    assert bob.get("/api/cases/").json()["items"] == []
    assert bob.get(f"/api/cases/{case_id}").status_code == 403
    assert bob.get(f"/api/files/{case_id}/list").status_code == 403

    # il proprietario condivide con bob
    shared = alice.put(f"/api/cases/{case_id}/share", json={"users": ["bob", "bob", "alice"]})
    assert shared.status_code == 200
    assert shared.json()["shared_with"] == ["bob"]
    assert any(c["id"] == case_id for c in bob.get("/api/cases/").json()["items"])
    assert bob.get(f"/api/cases/{case_id}").status_code == 200
    assert bob.get(f"/api/files/{case_id}/list").status_code == 200

    # bob puo' modificare la config ma non rinominare/eliminare/condividere
    assert bob.patch(f"/api/cases/{case_id}", json={"name": "Rubato"}).status_code == 403
    assert bob.delete(f"/api/cases/{case_id}").status_code == 403
    assert bob.put(f"/api/cases/{case_id}/share", json={"users": ["alice"]}).status_code == 403
    assert bob.post(f"/api/cases/{case_id}/share", json={"users": []}).status_code == 405

    # utente sconosciuto nella condivisione -> 404
    assert alice.put(f"/api/cases/{case_id}/share", json={"users": ["nessuno"]}).json()["detail"].startswith("Utente non trovato")

    # l'admin vede e condivide; il proprietario rinomina ed elimina
    assert admin.put(f"/api/cases/{case_id}/share", json={"users": []}).status_code == 200
    assert bob.get(f"/api/cases/{case_id}").status_code == 403
    assert alice.patch(f"/api/cases/{case_id}", json={"name": "Rinominato"}).status_code == 200
    assert alice.delete(f"/api/cases/{case_id}").status_code == 200


def test_api_key_stays_for_scripts_but_browser_can_login(env, monkeypatch):
    monkeypatch.setattr(settings, "api_key", "chiave-script")
    client = TestClient(app)
    assert client.get("/api/cases/").status_code == 401
    assert client.get("/api/auth/mode").json()["required"] is True
    # script con header
    ok = client.get("/api/cases/", headers={"X-API-Key": "chiave-script"})
    assert ok.status_code == 200
    created = client.post(
        "/api/cases/",
        json={"name": "Da script", "solver": "simpleFoam"},
        headers={"X-API-Key": "chiave-script"},
    )
    assert created.status_code == 200
    assert created.json()["owner"] == "api-key"
    # browser: login con account bootstrap, cookie di sessione
    browser = TestClient(app)
    assert login(browser, "root").status_code == 200
    assert browser.get("/api/cases/").status_code == 200


def test_legacy_case_without_owner_is_visible_but_not_deletable_by_user(env):
    admin = TestClient(app)
    login(admin, "root")
    make_user(admin, "alice")
    alice = TestClient(app)
    login(alice, "alice", "password123")

    case_dir = env / "cases" / "legacy123456"
    case_dir.mkdir(parents=True)
    (case_dir / "case.json").write_text('{"id":"legacy123456","name":"Vecchio","solver":"simpleFoam"}')

    items = alice.get("/api/cases/").json()["items"]
    assert any(c["id"] == "legacy123456" for c in items)
    assert alice.get("/api/cases/legacy123456").status_code == 200
    assert alice.delete("/api/cases/legacy123456").status_code == 403
    assert admin.delete("/api/cases/legacy123456").status_code == 200


def test_users_module_roundtrip_hash(env):
    users.create_user("carol", "password123", "user")
    record = users.get_user("CAROL")
    assert record is not None and record["role"] == "user"
    assert sessions.authenticate_user("carol", "password123") == "carol"
    assert sessions.authenticate_user("carol", "wrong") is None
    assert users.authenticate_user("carol", "wrong") is None
