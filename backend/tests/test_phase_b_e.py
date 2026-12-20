"""Fasi B–E del 15° ciclo (accettazione backend): errori strutturati (D2),
parità costanti worker/API (E1), cache risultati (E3), quota e list_files
(E6), health e scheduler di pulizia (E7)."""

import importlib.util
import os
import shutil
import tempfile
from pathlib import Path

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import fakeredis
import pytest
from app.config import settings
from app.main import app
from app.routers import jobs
from fastapi.testclient import TestClient

client = TestClient(app)
ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(autouse=True)
def _clean_cases_after_test():
    before = set(settings.cases_root.iterdir()) if settings.cases_root.exists() else set()
    yield
    for path in settings.cases_root.iterdir():
        if path not in before:
            shutil.rmtree(path, ignore_errors=True)


@pytest.fixture
def fake_redis(monkeypatch):
    redis = fakeredis.FakeRedis()
    monkeypatch.setattr(jobs, "redis_client", lambda: redis)
    return redis


def create_case(name="caso fasi"):
    res = client.post("/api/cases/", json={"name": name, "solver": "simpleFoam"})
    assert res.status_code == 200, res.text
    return res.json()["id"]


# ---------------------------------------------------------------- D2


def test_error_has_stable_code():
    res = client.get("/api/cases/non-esiste")
    assert res.status_code == 404
    body = res.json()
    assert body["code"] == "case.not_found"
    assert body["message"] == body["detail"]
    assert "params" in body


# ---------------------------------------------------------------- E1


def test_meta_solvers_match_worker_constants():
    spec = importlib.util.spec_from_file_location(
        "worker_constants", ROOT / "worker" / "constants.py"
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    res = client.get("/api/meta")
    assert res.status_code == 200
    body = res.json()
    assert body["solvers"] == sorted(mod.ALLOWED_SOLVERS)
    assert len(body["solvers"]) == 9
    assert "interFoam" in body["solvers"]
    assert body["terminal_commands"] == mod.TERMINAL_COMMANDS
    assert sorted(mod.TERMINAL_ARGV) == sorted(mod.TERMINAL_COMMANDS)


# ---------------------------------------------------------------- E6


def test_upload_over_case_quota_returns_507(fake_redis, monkeypatch):
    case_id = create_case("quota")
    monkeypatch.setattr(settings, "max_case_storage_mb", 0.000001)  # ~1 byte

    res = client.post(
        f"/api/files/{case_id}/upload/constant/big.txt",
        files={"file": ("big.txt", b"x" * 2048, "text/plain")},
    )
    assert res.status_code == 507, res.text
    assert res.json()["code"] == "storage.quota_exceeded"


def test_list_files_depth_and_exclude():
    case_id = create_case("elenco")
    case_dir = settings.cases_root / case_id
    (case_dir / "constant" / "triSurface").mkdir(parents=True, exist_ok=True)
    (case_dir / "constant" / "a.txt").write_text("a")
    (case_dir / "constant" / "triSurface" / "ala.stl").write_text("stl")
    (case_dir / "VTK" / "sub").mkdir(parents=True, exist_ok=True)
    (case_dir / "VTK" / "sub" / "x.vtk").write_text("vtk")

    res = client.get(
        f"/api/files/{case_id}/list",
        params={"prefix": "constant", "depth": 1, "exclude": "VTK,processor"},
    )
    assert res.status_code == 200
    paths = [f["path"] for f in res.json()["files"]]
    assert "constant/a.txt" in paths
    assert "constant/triSurface/ala.stl" not in paths  # oltre depth 1

    res = client.get(f"/api/files/{case_id}/list", params={"exclude": "VTK,processor"})
    all_paths = [f["path"] for f in res.json()["files"]]
    assert not any(p.startswith("VTK/") for p in all_paths)
    assert "constant/triSurface/ala.stl" in all_paths


# ---------------------------------------------------------------- E7


def test_health_includes_worker_queue_disk():
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    for key in ("worker", "queue", "disk"):
        assert key in body
    assert body["disk"] is None or {"free_mb", "total_mb", "used_percent"} <= set(body["disk"])


def test_cleanup_runs_on_request_not_with_api_timer(monkeypatch):
    """La pulizia TTL periodica vive nel beat del worker (Fase A6 16° ciclo);
    l'endpoint accoda il task (Fase C2 17° ciclo)."""
    import app.main as main_mod
    from app.routers import cases as cases_mod

    assert not hasattr(main_mod, "start_cleanup_scheduler")
    sent = {}
    monkeypatch.setattr(
        cases_mod.celery_app,
        "send_task",
        lambda name, **kw: sent.update(name=name, **kw) or type("T", (), {"id": "task-1"})(),
    )
    res = client.post("/api/cases/cleanup?ttl_days=30")
    assert res.status_code == 200
    assert res.json() == {"status": "queued", "task_id": "task-1", "ttl_days": 30}
    assert sent["name"] == "tasks.cleanup_old_cases"
    assert sent["kwargs"] == {"ttl_days": 30}
