"""Test della Fase 4: template, confronto run, report PDF, pulizia casi."""

import json
import os
import tempfile
from datetime import datetime, timedelta, timezone

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import fakeredis
import pytest
from app.config import settings
from app.main import app
from app.routers import jobs
from fastapi.testclient import TestClient

client = TestClient(app)


def create_case(name="caso fase4", template=""):
    payload = {"name": name, "solver": "simpleFoam"}
    if template:
        payload["template"] = template
    response = client.post("/api/cases/", json=payload)
    assert response.status_code == 200, response.text
    return response.json()["id"]


# --- 4.1 template reali -----------------------------------------------------


def test_heat_transfer_template_sets_buoyant_solver_and_thermal_bc():
    case_id = create_case("scambio termico", template="heat_transfer")

    data = client.get(f"/api/cases/{case_id}").json()
    assert data["meta"]["solver"] == "buoyantSimpleFoam"
    config = data["config"]
    assert config["physics"]["solver"] == "buoyantSimpleFoam"
    walls = next(bc for bc in config["boundaries"] if bc["name"] == "walls")
    assert walls["T_type"] == "fixedValue"
    assert walls["T_value"] > 300
    inlet = next(bc for bc in config["boundaries"] if bc["name"] == "inlet")
    assert inlet["T_type"] == "fixedValue"

    case_dir = settings.cases_root / case_id
    assert (case_dir / "0" / "T").is_file()
    assert "buoyantSimpleFoam" in (case_dir / "system" / "controlDict").read_text()


def test_transient_template_sets_pimple_and_time_step():
    case_id = create_case("transitorio", template="transient")
    config = client.get(f"/api/cases/{case_id}").json()["config"]
    assert config["physics"]["solver"] == "pimpleFoam"
    assert config["physics"]["delta_t"] <= 0.01


def test_unknown_template_is_rejected():
    response = client.post(
        "/api/cases/", json={"name": "x", "solver": "simpleFoam", "template": "boh"}
    )
    assert response.status_code == 422


# --- 4.2 confronto tra due run ---------------------------------------------


def test_compare_returns_residuals_and_forces_of_two_archived_runs():
    case_id = create_case("confronto")
    case_dir = settings.cases_root / case_id
    meta_file = case_dir / "case.json"
    meta = json.loads(meta_file.read_text())
    meta["runs"] = [
        {
            "job_id": "run-aaaa",
            "kind": "run",
            "processors": 2,
            "dispatched_at": "2026-12-15T10:00:00Z",
        },
        {
            "job_id": "run-bbbb",
            "kind": "run",
            "processors": 2,
            "dispatched_at": "2026-12-15T11:00:00Z",
        },
    ]
    meta_file.write_text(json.dumps(meta))

    runs_dir = case_dir / "postProcessing" / "runs"
    runs_dir.mkdir(parents=True, exist_ok=True)
    forces_text = (
        "# Time (p) (v) ((px py pz) (vx vy vz) (porx pory porz))\n"
        "1.0 ((1 0 0) (0 0 0) (0 0 0)) ((0 1 0) (0 0 0) (0 0 0))\n"
    )
    (runs_dir / "run-aaaa.json").write_text(
        json.dumps(
            {"job_id": "run-aaaa", "residuals": {"p": [1e-1, 1e-2]}, "forces_text": forces_text}
        )
    )
    (runs_dir / "run-bbbb.json").write_text(
        json.dumps(
            {"job_id": "run-bbbb", "residuals": {"p": [2e-1, 3e-3]}, "forces_text": forces_text}
        )
    )

    response = client.get(f"/api/jobs/case/{case_id}/compare?run_a=run-aaaa&run_b=run-bbbb")
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["run_a"]["job_id"] == "run-aaaa"
    assert data["run_a"]["residuals"]["p"] == [1e-1, 1e-2]
    assert data["run_b"]["residuals"]["p"] == [2e-1, 3e-3]
    assert data["run_a"]["forces"][0]["fx"] == 1.0
    assert data["run_a"]["forces"][0]["my"] == 1.0


def test_compare_404_when_run_archive_is_missing():
    case_id = create_case("confronto mancante")
    meta_file = settings.cases_root / case_id / "case.json"
    meta = json.loads(meta_file.read_text())
    meta["runs"] = [
        {
            "job_id": "run-cccc",
            "kind": "run",
            "processors": 1,
            "dispatched_at": "2026-12-15T10:00:00Z",
        },
        {
            "job_id": "run-dddd",
            "kind": "run",
            "processors": 1,
            "dispatched_at": "2026-12-15T11:00:00Z",
        },
    ]
    meta_file.write_text(json.dumps(meta))

    response = client.get(f"/api/jobs/case/{case_id}/compare?run_a=run-cccc&run_b=run-dddd")
    assert response.status_code == 404
    assert "non disponibili" in response.json()["detail"]


# --- 4.3 report PDF ---------------------------------------------------------


def test_report_export_returns_a_pdf_with_case_data():
    case_id = create_case("report pdf", template="heat_transfer")
    case_dir = settings.cases_root / case_id
    post = case_dir / "postProcessing"
    post.mkdir(exist_ok=True)
    (post / "mesh_report.json").write_text(
        json.dumps({"cells": 1200, "points": 1500, "faces": 4000, "mesh_valid": True})
    )
    (post / "residuals.json").write_text(json.dumps({"p": [1e-2, 1e-5], "Ux": [1e-3, 1e-6]}))

    response = client.get(f"/api/jobs/case/{case_id}/report/export")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/pdf")
    assert "attachment" in response.headers["content-disposition"]
    body = response.content
    assert body.startswith(b"%PDF-1.4")
    assert b"report pdf" in body
    assert b"buoyantSimpleFoam" in body
    assert b"Boundary conditions" in body
    assert b"1200" in body


# --- 4.4 pulizia automatica dei casi vecchi --------------------------------


def _age_case(case_id, days=40):
    meta_file = settings.cases_root / case_id / "case.json"
    meta = json.loads(meta_file.read_text())
    meta["updated_at"] = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    meta_file.write_text(json.dumps(meta))


def test_cleanup_endpoint_queues_worker_task(monkeypatch):
    """Fase C2: la pulizia manuale accoda il task del worker, unica logica TTL."""
    from app.routers import cases as cases_router

    sent = {}

    class FakeResult:
        id = "task-cleanup-1"

    def fake_send_task(name, kwargs=None, **_extra):
        sent["name"] = name
        sent["kwargs"] = kwargs or {}
        return FakeResult()

    monkeypatch.setattr(cases_router.celery_app, "send_task", fake_send_task)
    old_id = create_case("vecchio")
    _age_case(old_id)

    response = client.post("/api/cases/cleanup?ttl_days=30")

    assert response.status_code == 200
    assert response.json() == {"status": "queued", "task_id": "task-cleanup-1", "ttl_days": 30}
    assert sent == {"name": "tasks.cleanup_old_cases", "kwargs": {"ttl_days": 30}}
    # l'endpoint non elimina nulla in prima persona: lo fa il worker
    assert (settings.cases_root / old_id).exists()


def test_cleanup_endpoint_default_ttl_has_no_kwargs(monkeypatch):
    from app.routers import cases as cases_router

    sent = {}

    class FakeResult:
        id = "task-cleanup-2"

    def fake_send_task(name, kwargs=None, **_extra):
        sent["name"] = name
        sent["kwargs"] = kwargs or {}
        return FakeResult()

    monkeypatch.setattr(cases_router.celery_app, "send_task", fake_send_task)

    response = client.post("/api/cases/cleanup")

    assert response.status_code == 200
    assert response.json()["ttl_days"] is None
    assert sent == {"name": "tasks.cleanup_old_cases", "kwargs": {}}
