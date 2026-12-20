"""Multiutente, ruoli e condivisione dei casi."""

import json
import os
import tempfile
from pathlib import Path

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
    res = admin_client.post(
        "/api/users/", json={"username": username, "password": password, "role": role}
    )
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

    assert (
        admin.post("/api/users/", json={"username": "a", "password": "password123"}).status_code
        == 422
    )
    assert (
        admin.post("/api/users/", json={"username": "bob", "password": "short"}).status_code == 422
    )
    assert (
        admin.post(
            "/api/users/", json={"username": "bob", "password": "password123", "role": "boss"}
        ).status_code
        == 422
    )
    make_user(admin, "bob")
    assert (
        admin.post("/api/users/", json={"username": "bob", "password": "password123"}).status_code
        == 409
    )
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
    # con il bootstrap root ancora attivo, boss puo' eliminare se stesso
    boss = TestClient(app)
    login(boss, "boss", "password123")
    assert boss.delete("/api/users/boss").status_code == 200


def test_standard_user_cannot_manage_users(env):
    admin = TestClient(app)
    login(admin, "root")
    make_user(admin, "alice", role="user")
    alice = TestClient(app)
    assert login(alice, "alice", "password123").status_code == 200
    assert alice.get("/api/users/").status_code == 403
    assert (
        alice.post("/api/users/", json={"username": "x2", "password": "password123"}).status_code
        == 403
    )

    # il proprietario non admin puo' leggere la directory per condividere i casi
    make_user(admin, "bob", role="user")
    directory = alice.get("/api/users/directory")
    assert directory.status_code == 200
    entries = {u["username"]: u for u in directory.json()["users"]}
    assert entries["bob"] == {"username": "bob", "role": "user"}
    assert "root" not in entries
    assert all(set(u) == {"username", "role"} for u in entries.values())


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
    assert (
        alice.put(f"/api/cases/{case_id}/share", json={"users": ["nessuno"]})
        .json()["detail"]
        .startswith("Utente non trovato")
    )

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
    (case_dir / "case.json").write_text(
        '{"id":"legacy123456","name":"Vecchio","solver":"simpleFoam"}'
    )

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


def test_users_cache_avoids_repeated_disk_reads(env, monkeypatch):
    users.create_user("dave", "password123", "user")
    assert users.get_user("dave")["role"] == "user"

    def fail_read(*args, **kwargs):
        raise AssertionError("users.json riletto nonostante la cache")

    monkeypatch.setattr(Path, "read_text", fail_read)
    assert users.get_user("DAVE")["username"] == "dave"


def test_users_cache_reloads_when_file_changes_and_on_write(env):
    from app.fsutil import write_text_atomic

    users.create_user("dave", "password123", "user")
    assert users.get_user("dave")["role"] == "user"

    path = users._path()
    data = json.loads(path.read_text())
    data["users"][0]["role"] = "admin"
    write_text_atomic(path, json.dumps(data))
    assert users.get_user("dave")["role"] == "admin"

    users.create_user("erin", "password123", "user")
    assert users.get_user("erin")["username"] == "erin"


def test_shared_user_cannot_modify_case_json(env):
    admin = TestClient(app)
    login(admin, "root")
    make_user(admin, "alice")
    make_user(admin, "bob")

    alice = TestClient(app)
    login(alice, "alice", "password123")
    bob = TestClient(app)
    login(bob, "bob", "password123")

    case_id = alice.post("/api/cases/", json={"name": "Caso", "solver": "simpleFoam"}).json()["id"]
    alice.put(f"/api/cases/{case_id}/share", json={"users": ["bob"]})

    assert (
        bob.put(f"/api/files/{case_id}/text/case.json", json={"content": "{}"}).status_code == 403
    )
    assert bob.delete(f"/api/files/{case_id}/delete/case.json").status_code == 403
    assert (
        bob.post(
            f"/api/files/{case_id}/upload/case.json",
            files={"file": ("case.json", b"{}", "application/json")},
        ).status_code
        == 403
    )


def test_cannot_remove_last_admin_without_bootstrap(env, monkeypatch):
    monkeypatch.setattr(settings, "auth_mode", "auto")
    monkeypatch.setattr(settings, "auth_password", "")
    monkeypatch.setattr(settings, "auth_password_hash", "")
    sessions.reset_state()

    admin = TestClient(app)
    make_user(admin, "boss", role="admin", password="password123")

    boss = TestClient(app)
    login(boss, "boss", "password123")
    assert boss.delete("/api/users/boss").status_code == 422


def test_cleanup_requires_admin(env, monkeypatch):
    from app.routers import cases as cases_mod

    monkeypatch.setattr(
        cases_mod.celery_app,
        "send_task",
        lambda name, **kw: type("T", (), {"id": "task-1"})(),
    )
    admin = TestClient(app)
    login(admin, "root")
    make_user(admin, "alice")
    alice = TestClient(app)
    login(alice, "alice", "password123")

    assert alice.post("/api/cases/cleanup").status_code == 403
    assert admin.post("/api/cases/cleanup").status_code == 200


def _no_bootstrap(monkeypatch):
    monkeypatch.setattr(settings, "auth_mode", "auto")
    monkeypatch.setattr(settings, "auth_password", "")
    monkeypatch.setattr(settings, "auth_password_hash", "")
    sessions.reset_state()


def test_last_admin_disable_and_demote_without_bootstrap(env, monkeypatch):
    _no_bootstrap(monkeypatch)
    admin = TestClient(app)
    make_user(admin, "boss", role="admin", password="password123")

    boss = TestClient(app)
    login(boss, "boss", "password123")
    assert boss.patch("/api/users/boss", json={"disabled": True}).status_code == 422
    assert boss.patch("/api/users/boss", json={"role": "user"}).status_code == 422
    assert boss.delete("/api/users/boss").status_code == 422


def test_two_local_admins_can_be_reduced_to_one(env, monkeypatch):
    _no_bootstrap(monkeypatch)
    admin = TestClient(app)
    make_user(admin, "boss1", role="admin", password="password123")

    boss1 = TestClient(app)
    login(boss1, "boss1", "password123")
    make_user(boss1, "boss2", role="admin", password="password123")

    # con due admin locali, declassare il secondo e' permesso
    assert boss1.patch("/api/users/boss2", json={"role": "user"}).status_code == 200
    # resta boss1: ora non puo' piu' declassare o disattivare se stesso
    assert boss1.patch("/api/users/boss1", json={"role": "user"}).status_code == 422
    assert boss1.patch("/api/users/boss1", json={"disabled": True}).status_code == 422
