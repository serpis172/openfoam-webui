"""20° ciclo: dominio intero, log/worker nel job status, controllo servizi."""

import json
import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import numpy as np
import pytest
from app import domain_auto, geometry_analysis
from app.config import settings
from app.errors import ApiError
from app.routers import system
from app.routers.jobs import runs


def test_geometria_suggest_domain_arrotonda_interi():
    bounds = np.array([[-0.4, -0.6, -0.35], [1.7, 0.9, 0.55]], dtype=float)
    out = geometry_analysis.suggest_domain(bounds, length=1.3)
    assert out["min"] == [-5.0, -5.0, -3.0]
    assert out["max"] == [10.0, 5.0, 4.0]
    assert all(v == int(v) for v in out["min"] + out["max"])


def test_domain_auto_suggest_domain_intero_contiene_geometria():
    out = domain_auto.suggest_domain([-0.434, -0.51, -0.2], [1.237, 0.62, 0.45])
    assert all(isinstance(v, int) for v in out["domain_min"] + out["domain_max"])
    assert out["domain_min"][0] <= -0.434
    assert out["domain_max"][0] >= 1.237
    assert out["domain_min"][1] <= -0.51 and out["domain_max"][1] >= 0.62
    assert out["domain_min"][2] <= -0.2 and out["domain_max"][2] >= 0.45


def test_job_status_espone_log_tail_e_worker_online(monkeypatch, tmp_path):
    case_dir = tmp_path / "cases" / "c1"
    case_dir.mkdir(parents=True)
    (case_dir / "case.json").write_text(
        json.dumps(
            {
                "runs": [
                    {
                        "job_id": "j1",
                        "kind": "mesh",
                        "dispatched_at": "2026-01-01T00:00:00Z",
                    }
                ]
            }
        )
    )
    (case_dir / "log.blockMesh").write_text("\n".join(f"riga {i}" for i in range(60)) + "\n")

    class FakeResult:
        state = "STARTED"
        info = {"step": "blockMesh"}

    monkeypatch.setattr(runs.celery_app, "AsyncResult", lambda job_id: FakeResult())
    monkeypatch.setattr(runs, "lookup_job_case", lambda job_id: "c1")
    monkeypatch.setattr(runs, "cancelled_jobs", lambda ids: set())
    monkeypatch.setattr(runs, "estimate_progress", lambda *a, **k: 10)
    monkeypatch.setattr(runs.settings, "data_root", tmp_path)

    monkeypatch.setattr(runs, "_map_run_status", lambda *a, **k: "meshing")
    body = runs.job_status("j1")
    assert body["kind"] == "mesh"
    assert body["log_tail"] == [f"riga {i}" for i in range(20, 60)]
    assert body["worker_online"] is None

    monkeypatch.setattr(runs, "_map_run_status", lambda *a, **k: "queued")
    monkeypatch.setattr(
        runs.celery_app.control, "ping", lambda timeout=0.25: [{"celery@w": {"ok": "pong"}}]
    )
    assert runs.job_status("j1")["worker_online"] is True

    def boom(timeout=0.25):
        raise RuntimeError("broker giu")

    monkeypatch.setattr(runs.celery_app.control, "ping", boom)
    assert runs.job_status("j1")["worker_online"] is False


def test_ordered_targets_ferma_prima_worker_poi_api():
    containers = [
        {"Id": "api1", "Labels": {"com.docker.compose.service": "api"}},
        {"Id": "redis1", "Labels": {"com.docker.compose.service": "redis"}},
        {"Id": "worker1", "Labels": {"com.docker.compose.service": "worker"}},
    ]
    assert system._ordered_targets(containers) == [
        ("worker", "worker1"),
        ("redis", "redis1"),
        ("api", "api1"),
    ]


def _fake_request():
    return object()


def _patch_identity(monkeypatch, role):
    monkeypatch.setattr(system, "current_identity", lambda request: {"role": role})


def test_system_richiede_admin(monkeypatch):
    _patch_identity(monkeypatch, "user")
    with pytest.raises(ApiError) as exc:
        system._execute("restart", _fake_request())
    assert exc.value.status_code == 403
    assert exc.value.code == "admin.required"


def test_system_controllo_disabilitato(monkeypatch):
    _patch_identity(monkeypatch, "admin")
    monkeypatch.setattr(settings, "webui_control_enabled", False)
    with pytest.raises(ApiError) as exc:
        system._execute("stop", _fake_request())
    assert exc.value.status_code == 503
    assert exc.value.code == "system.control_unavailable"


def test_system_avvia_azione_ordinata(monkeypatch, tmp_path):
    _patch_identity(monkeypatch, "admin")
    sock = tmp_path / "docker.sock"
    sock.write_text("")
    monkeypatch.setattr(settings, "webui_control_enabled", True)
    monkeypatch.setattr(settings, "docker_socket", str(sock))
    monkeypatch.setattr(settings, "compose_project", "openfoam-webui")
    monkeypatch.setattr(
        system,
        "_compose_containers",
        lambda path, project: [
            {"Id": "api1", "Labels": {"com.docker.compose.service": "api"}},
            {"Id": "worker1", "Labels": {"com.docker.compose.service": "worker"}},
        ],
    )
    started = {}

    class FakeThread:
        def __init__(self, target=None, args=None, daemon=None):
            started["target"] = target
            started["args"] = args
            started["daemon"] = daemon

        def start(self):
            started["started"] = True

    monkeypatch.setattr(system.threading, "Thread", FakeThread)

    out = system._execute("restart", _fake_request())
    assert out == {"status": "restarting", "services": ["worker", "api"]}
    assert started["started"] is True
    assert started["daemon"] is True
    assert started["target"] is system._run_action
    assert started["args"][0] == "restart"
    assert started["args"][1] == [("worker", "worker1"), ("api", "api1")]


def test_system_nessun_container_compose(monkeypatch, tmp_path):
    _patch_identity(monkeypatch, "admin")
    sock = tmp_path / "docker.sock"
    sock.write_text("")
    monkeypatch.setattr(settings, "webui_control_enabled", True)
    monkeypatch.setattr(settings, "docker_socket", str(sock))
    monkeypatch.setattr(system, "_compose_containers", lambda path, project: [])
    with pytest.raises(ApiError) as exc:
        system._execute("stop", _fake_request())
    assert exc.value.status_code == 503
    assert exc.value.code == "system.control_failed"
