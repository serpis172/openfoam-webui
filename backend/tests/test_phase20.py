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
    seen = {}

    def ping(timeout=0.0):
        seen["timeout"] = timeout
        return [{"celery@w": {"ok": "pong"}}]

    monkeypatch.setattr(runs.celery_app.control, "ping", ping)
    assert runs.job_status("j1")["worker_online"] is True
    assert seen["timeout"] >= 1.0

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


def test_resources_legge_temperature_potenza_e_thermal_zone(tmp_path, monkeypatch):
    from app import resources

    hw = tmp_path / "hwmon" / "hwmon0"
    hw.mkdir(parents=True)
    (hw / "name").write_text("coretemp\n")
    (hw / "temp1_input").write_text("55000\n")
    (hw / "temp1_label").write_text("Package id 0\n")
    (hw / "power1_input").write_text("65000000\n")
    (hw / "power1_label").write_text("package-0\n")

    hw2 = tmp_path / "hwmon" / "hwmon1"
    hw2.mkdir(parents=True)
    (hw2 / "name").write_text("zenpower\n")
    (hw2 / "temp1_input").write_text("48000\n")
    (hw2 / "temp1_label").write_text("Tctl\n")

    tz = tmp_path / "thermal" / "thermal_zone0"
    tz.mkdir(parents=True)
    (tz / "type").write_text("x86_pkg_temp\n")
    (tz / "temp").write_text("57000\n")

    sensors = resources._hwmon_sensors(str(tmp_path / "hwmon"))
    assert sensors["t:coretemp:Package id 0"] == 55.0
    assert sensors["p:coretemp:package-0"] == 65.0
    assert sensors["t:zenpower:Tctl"] == 48.0
    assert resources._temperature_for(sensors, ("package", "tctl")) == 55.0
    assert resources._power_for(sensors, ("package", "cpu")) == 65.0

    zones = resources._thermal_zones(str(tmp_path / "thermal"))
    assert zones["t:thermal:x86_pkg_temp"] == 57.0
    temps = {**zones, **sensors}
    assert resources._temperature_for(temps, ("package", "tctl", "x86_pkg_temp")) == 57.0


def test_rapl_somma_solo_i_package_non_i_sottodomini(tmp_path, monkeypatch):
    from app import resources

    base = tmp_path / "powercap"
    pkg = base / "intel-rapl:0"
    sub = base / "intel-rapl:0:0"
    for d, name, energy in ((pkg, "package-0", "1000000000"), (sub, "core", "500000000")):
        d.mkdir(parents=True)
        (d / "name").write_text(name + "\n")
        (d / "energy_uj").write_text(energy + "\n")
        (d / "max_energy_range_uj").write_text("999999999999\n")

    times = iter([10.0, 12.0])
    monkeypatch.setattr(resources.time, "monotonic", lambda: next(times))
    monkeypatch.setattr(resources, "_prev_rapl", {})
    assert resources.rapl_power_watts((str(base),)) == {}
    (pkg / "energy_uj").write_text("1001000000\n")
    (sub / "energy_uj").write_text("1500000000\n")
    first = resources.rapl_power_watts((str(base),))
    assert first == {"package-0": 0.5}


def test_script_avvio_rimuove_container_orfani():
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    for name in ("scripts/setup.sh", "scripts/webui.sh", "Makefile"):
        assert "--remove-orphans" in (root / name).read_text(encoding="utf-8"), name
