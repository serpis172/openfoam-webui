"""Fase B del 16° ciclo: database relazionale SQLite e fallback su file."""

import json
import os
import tempfile
from pathlib import Path

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import fakeredis
import pytest
from app import db
from app.config import settings
from app.main import app
from app.routers import jobs
from fastapi.testclient import TestClient

client = TestClient(app)


@pytest.fixture(autouse=True)
def isolated_db(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_root", tmp_path)
    monkeypatch.setattr(settings, "database_enabled", True)
    monkeypatch.setattr(settings, "database_path", "")
    (tmp_path / "cases").mkdir(parents=True, exist_ok=True)
    db.init()
    yield
    monkeypatch.undo()


def test_schema_creation_is_idempotent():
    assert db.init() is True
    assert db.init() is True
    conn_tables = (
        db._connect().execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
    )
    names = {row[0] for row in conn_tables}
    assert {"cases", "runs", "job_index"} <= names


def test_import_cases_twice_does_not_duplicate(tmp_path):
    case_dir = tmp_path / "cases" / "case000001"
    case_dir.mkdir(parents=True)
    meta = {
        "id": "case000001",
        "name": "Prova",
        "solver": "simpleFoam",
        "runs": [{"job_id": "job-1", "kind": "run"}],
    }
    (case_dir / "case.json").write_text(json.dumps(meta))
    assert db.import_cases(tmp_path / "cases") == 1
    assert db.import_cases(tmp_path / "cases") == 1
    conn = db._connect()
    assert conn.execute("SELECT COUNT(*) FROM cases").fetchone()[0] == 1
    assert conn.execute("SELECT COUNT(*) FROM runs").fetchone()[0] == 1
    assert conn.execute("SELECT COUNT(*) FROM job_index").fetchone()[0] == 1
    assert db.lookup_job_case("job-1") == "case000001"


def test_dual_write_and_query_without_reading_file(monkeypatch):
    meta = {"id": "case000002", "name": "DB", "solver": "interFoam", "runs": []}
    case_dir = settings.cases_root / "case000002"
    case_dir.mkdir(parents=True)
    (case_dir / "case.json").write_text(json.dumps(meta))
    assert db.upsert_case("case000002", meta, case_dir)
    listed = db.list_cases(settings.cases_root)
    assert listed["case000002"]["name"] == "DB"
    # il file non cambia: list_cases non lo rilegge
    calls = {"read": 0}
    original = Path.read_text

    def counting(self, *a, **k):
        if self.name == "case.json":
            calls["read"] += 1
        return original(self, *a, **k)

    monkeypatch.setattr(Path, "read_text", counting)
    db.list_cases(settings.cases_root)
    assert calls["read"] == 0


def test_db_disabled_falls_back_to_files(monkeypatch):
    monkeypatch.setattr(settings, "database_enabled", False)
    assert db.enabled() is False
    assert db.list_cases() is None
    assert db.upsert_case("x", {"id": "x"}) is False

    sync = fakeredis.FakeRedis()
    monkeypatch.setattr(jobs, "redis_client", lambda: sync)
    res = client.post("/api/cases/", json={"name": "Senza DB", "solver": "simpleFoam"})
    assert res.status_code == 200
    listed = client.get("/api/cases/").json()
    assert any(i["name"] == "Senza DB" for i in listed["items"])


def test_list_and_summary_use_db_and_create_delete_keep_it_in_sync(monkeypatch):
    sync = fakeredis.FakeRedis()
    monkeypatch.setattr(jobs, "redis_client", lambda: sync)
    created = client.post("/api/cases/", json={"name": "Con DB", "solver": "simpleFoam"})
    assert created.status_code == 200
    case_id = created.json()["id"]
    assert db.get_case(case_id)["name"] == "Con DB"
    listed = client.get("/api/cases/").json()
    assert any(i["id"] == case_id for i in listed["items"])
    summary = client.get("/api/cases/summary").json()
    assert summary["total"] >= 1
    assert client.delete(f"/api/cases/{case_id}").status_code == 200
    assert db.get_case(case_id) is None
