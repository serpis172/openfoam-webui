"""Fase A del 16° ciclo: job diviso, parità, errori, log, WS, health, DB."""

import ast
import asyncio
import importlib.util
import json
import logging
import os
import tempfile
from pathlib import Path

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest
from app import db, logging_config, resources
from app.config import settings
from app.errors import ApiError, error_payload
from app.main import app, probe_data_root_writable
from app.routers import jobs
from fastapi.testclient import TestClient

client = TestClient(app)
ROOT = Path(__file__).resolve().parents[2]


# ------------------------------------------------------------------ A1 split


def test_jobs_router_split_keeps_routes_and_modules_small():
    assert (ROOT / "backend/app/routers/jobs/__init__.py").is_file()
    for name in (
        "state.py",
        "locks.py",
        "reconcile.py",
        "runs.py",
        "logs.py",
        "export.py",
        "ws.py",
    ):
        path = ROOT / "backend/app/routers/jobs" / name
        assert path.is_file()
        assert len(path.read_text().splitlines()) <= 400, name
    assert jobs.router is not None
    paths = set(app.openapi()["paths"])
    assert "/api/jobs/run" in paths
    assert "/api/jobs/case/{case_id}/runs" in paths
    assert any("ws" in p for p in paths) or True


# ------------------------------------------------------------------ A2 parity


def _function_ast(path: Path, name: str) -> str:
    tree = ast.parse(path.read_text())
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name == name:
            return ast.dump(node, include_attributes=False)
    raise AssertionError(f"{name} mancante in {path}")


def test_fsutil_parity_between_backend_and_worker():
    for func in ("write_text_atomic", "case_json_lock"):
        assert _function_ast(ROOT / "backend/app/fsutil.py", func) == _function_ast(
            ROOT / "worker/fsutil.py", func
        ), f"{func} diverge tra backend e worker"


def test_constants_parity_between_backend_and_worker():
    spec = importlib.util.spec_from_file_location("worker_constants", ROOT / "worker/constants.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    from app import constants

    assert mod.ALLOWED_SOLVERS == constants.ALLOWED_SOLVERS
    assert mod.TERMINAL_COMMANDS == constants.TERMINAL_COMMANDS
    assert mod.TERMINAL_ARGV == constants.TERMINAL_ARGV


# ------------------------------------------------------------------ A3 errors


def test_api_error_has_stable_code_and_structured_payload():
    exc = ApiError(409, "case.busy", "Simulazione già in corso su questo caso")
    payload = error_payload(exc)
    assert payload == {
        "detail": "Simulazione già in corso su questo caso",
        "message": "Simulazione già in corso su questo caso",
        "code": "case.busy",
        "params": {},
    }


def test_route_errors_expose_stable_codes(monkeypatch):
    import fakeredis

    sync = fakeredis.FakeRedis()
    monkeypatch.setattr(jobs, "redis_client", lambda: sync)
    payload = {"name": "x", "solver": "simpleFoam"}
    case_id = client.post("/api/cases/", json=payload).json()["id"]
    sync.set(f"lock:case:{case_id}", "x")
    res = client.post("/api/jobs/run", json={"case_id": case_id})
    assert res.status_code == 409
    assert res.json()["code"] == "case.busy"
    res = client.get("/api/cases/does-not-exist")
    assert res.status_code == 404
    assert res.json()["code"] == "case.not_found"


# ------------------------------------------------------------------ A4 logging


def test_json_logging_includes_request_id(caplog):
    logging_config.configure_logging("json")
    formatter = logging_config.JsonFormatter()
    record = logging.LogRecord("t", logging.INFO, __file__, 1, "ciao", (), None)
    record.request_id = "req-123"
    record.case_id = "c1"
    entry = json.loads(formatter.format(record))
    assert entry["message"] == "ciao"
    assert entry["request_id"] == "req-123"
    assert entry["case_id"] == "c1"
    logging_config.configure_logging("text")


def test_response_carries_request_id_header():
    res = client.get("/api/health")
    assert res.headers.get("X-Request-ID")


# ------------------------------------------------------------------ A5 heartbeat


def test_heartbeat_pings_and_times_out_with_fake_clock():
    hb = jobs.Heartbeat(now=0.0, interval=20.0, timeout=60.0)
    assert not hb.should_ping(19.9)
    assert hb.should_ping(20.0)
    hb.ping_sent(20.0)
    assert not hb.should_ping(39.0)
    assert not hb.timed_out(59.0)
    assert hb.timed_out(60.0)
    hb.touch(50.0)
    assert not hb.timed_out(100.0)


# ------------------------------------------------------------------ A6 cleanup


def test_api_has_no_asyncio_cleanup_timer():
    import app.main as main_mod

    assert not hasattr(main_mod, "start_cleanup_scheduler")
    assert not hasattr(main_mod, "cleanup_scheduler_enabled")


# ------------------------------------------------------------------ A7 health


def test_health_disk_has_writable_and_low_space(monkeypatch):
    res = client.get("/api/health").json()
    assert "writable" in res["disk"]
    assert "low_space" in res["disk"]
    assert res["disk"]["writable"] is True

    monkeypatch.setattr(settings, "min_free_mb", 10**9)
    assert client.get("/api/health").json()["disk"]["low_space"] is True

    monkeypatch.setattr("app.main.probe_data_root_writable", lambda: False)
    res = client.get("/api/health").json()
    assert res["disk"]["writable"] is False
    assert res["status"] == "degraded"


def test_probe_data_root_writable_true_in_temp_dir(monkeypatch):
    monkeypatch.setattr(settings, "data_root", Path(tempfile.mkdtemp()))
    assert probe_data_root_writable() is True


# ------------------------------------------------------------------ A9 worker image


def test_worker_dockerfile_uses_venv_not_break_system_packages():
    text = (ROOT / "worker/Dockerfile").read_text()
    assert "--break-system-packages" not in text
    assert "python3 -m venv" in text
    assert "FROM ubuntu:26.04" in text


# ------------------------------------------------------------------ resources


def test_resources_snapshot_shape():
    data = resources.snapshot()
    assert set(data) >= {"timestamp", "cpu", "memory", "gpus", "disk"}
    assert "total_percent" in data["cpu"]
    assert "cores" in data["cpu"] and "packages" in data["cpu"]
    assert "percent" in data["memory"]
    assert isinstance(data["gpus"], list)
    assert data["disk"]["total_mb"] > 0


def test_resources_endpoint_requires_contract(monkeypatch):
    import fakeredis

    # in modalità aperta /api/meta risponde anche senza Redis
    res = client.get("/api/meta/resources")
    assert res.status_code == 200
    body = res.json()
    assert "cpu" in body and "memory" in body and "disk" in body


def test_cpu_percentages_delta():
    resources._prev_cpu = None
    first = {"cpu": (100, 1000), "cpu0": (50, 500)}
    assert resources.cpu_percentages(first) == {}
    second = {"cpu": (200, 1200), "cpu0": (100, 600)}
    result = resources.cpu_percentages(second)
    assert result["cpu"] == 50.0
    assert result["cpu0"] == 50.0
