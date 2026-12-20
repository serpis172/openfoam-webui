"""Router jobs: lock/409, validazione config, stato run, cancel, WebSocket."""

import json
import os
import shutil
import tempfile
from pathlib import Path

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import fakeredis
import fakeredis.aioredis
import pytest
from app.main import app
from app.routers import cases as cases_router
from app.routers import jobs
from fastapi.testclient import TestClient

client = TestClient(app)


@pytest.fixture(autouse=True)
def _clean_cases_after_test():
    """Evita che i casi creati qui consumino MAX_CASES per i moduli successivi."""
    before = set(jobs.settings.cases_root.iterdir()) if jobs.settings.cases_root.exists() else set()
    yield
    for path in jobs.settings.cases_root.iterdir():
        if path not in before:
            shutil.rmtree(path, ignore_errors=True)


@pytest.fixture
def fake(monkeypatch):
    sync = fakeredis.FakeRedis()
    monkeypatch.setattr(jobs, "redis_client", lambda: sync)

    class Sent:
        calls = []

    class FakeTask:
        id = "job-abc"

    def send_task(name, args=None):
        Sent.calls.append((name, args))
        return FakeTask()

    monkeypatch.setattr(jobs.celery_app, "send_task", send_task)
    monkeypatch.setattr(
        jobs.celery_app.control, "revoke", lambda *a, **k: Sent.calls.append(("revoke", a, k))
    )
    Sent.calls = []
    Sent.redis = sync
    return Sent


@pytest.fixture
def case_id():
    r = client.post("/api/cases/", json={"name": "t", "solver": "simpleFoam"})
    return r.json()["id"]


def test_run_dispatches_and_records(fake, case_id):
    r = client.post("/api/jobs/run", json={"case_id": case_id})
    assert r.status_code == 200
    assert fake.calls == [("tasks.run_openfoam_case", [case_id])]
    runs = json.loads((jobs.settings.cases_root / case_id / "case.json").read_text())["runs"]
    assert runs[0]["job_id"] == "job-abc"


def test_cases_summary_lists_running_runs(fake, case_id, monkeypatch):
    class Running:
        state = "RUNNING"
        info = {"step": "simpleFoam"}
        date_done = None

    monkeypatch.setattr(jobs.celery_app, "AsyncResult", lambda job_id: Running())
    client.post("/api/jobs/run", json={"case_id": case_id})
    r = client.get("/api/cases/summary").json()
    assert r["total"] >= 1
    run = next(x for x in r["running"] if x["case_id"] == case_id)
    assert run["case_name"] == "t" and run["status"] == "running"
    assert run["step"] == "simpleFoam" and run["kind"] == "run"


def test_cases_summary_skips_finished_runs(fake, case_id, monkeypatch):
    monkeypatch.setattr(
        jobs.celery_app,
        "AsyncResult",
        lambda job_id: (_ for _ in ()).throw(AssertionError("non deve leggere run concluse")),
    )
    client.post("/api/jobs/run", json={"case_id": case_id})
    meta_file = jobs.settings.cases_root / case_id / "case.json"
    meta = json.loads(meta_file.read_text())
    meta["runs"][0].update({"status": "completed", "finished_at": "2026-12-19T10:00:00Z"})
    meta_file.write_text(json.dumps(meta))
    r = client.get("/api/cases/summary").json()
    assert all(x["case_id"] != case_id for x in r["running"])


def test_busy_case_returns_409_and_does_not_queue(fake, case_id):
    fake.redis.set(f"lock:case:{case_id}", "x")
    r = client.post("/api/jobs/run", json={"case_id": case_id})
    assert r.status_code == 409
    assert "già in corso" in r.json()["detail"]
    assert fake.calls == []


def test_broken_config_returns_422_before_queueing(fake, case_id):
    cfg = jobs.settings.cases_root / case_id / "config.json"
    data = json.loads(cfg.read_text())
    data["physics"]["solver"] = "rm -rf /"
    cfg.write_text(json.dumps(data))
    r = client.post("/api/jobs/mesh", json={"case_id": case_id})
    assert r.status_code == 422
    assert fake.calls == []


def test_invalid_json_config_returns_422(fake, case_id):
    (jobs.settings.cases_root / case_id / "config.json").write_text("{not json")
    assert client.post("/api/jobs/run", json={"case_id": case_id}).status_code == 422


def test_cancel_is_cooperative_not_terminate(fake):
    r = client.post("/api/jobs/job-abc/cancel")
    assert r.status_code == 200
    assert fake.redis.get("cancel:job-abc") == b"1"
    name, args, kwargs = fake.calls[-1]
    assert name == "revoke" and "terminate" not in kwargs


@pytest.mark.parametrize(
    "state,kind,step,expected",
    [
        ("PENDING", "run", None, "queued"),
        ("RUNNING", "run", "simpleFoam", "running"),
        ("RUNNING", "run", "blockMesh", "meshing"),
        ("RUNNING", "mesh", "foamToVTK", "meshing"),
        ("RUNNING", "run", "foamToVTK", "postprocessing"),
        ("STARTED", "run", None, "running"),
        ("SUCCESS", "run", None, "completed"),
        ("FAILURE", "run", None, "failed"),
        ("REVOKED", "run", None, "cancelled"),
    ],
)
def test_status_mapping_includes_custom_running_state(state, kind, step, expected):
    assert jobs._map_run_status(state, kind, step) == expected


def test_log_endpoints_read_tail_only(fake, case_id):
    d = jobs.settings.cases_root / case_id
    (d / "log.simpleFoam").write_text("\n".join(f"riga {i}" for i in range(5000)))
    r = client.get(f"/api/jobs/case/{case_id}/logs").json()
    log = r["logs"][0]
    assert log["tail"][-1] == "riga 4999" and len(log["tail"]) == 100
    one = client.get(f"/api/jobs/case/{case_id}/log/log.simpleFoam?tail=3").json()
    assert one["tail"] == ["riga 4997", "riga 4998", "riga 4999"]


def test_websocket_snapshot_then_live_events(monkeypatch, case_id):
    server = fakeredis.FakeServer()
    monkeypatch.setattr(
        jobs, "make_async_redis", lambda: fakeredis.aioredis.FakeRedis(server=server)
    )
    d = jobs.settings.cases_root / case_id
    (d / "log.simpleFoam").write_text("a\nb\n")
    publisher = fakeredis.FakeRedis(server=server)

    with client.websocket_connect(f"/api/jobs/case/{case_id}/ws") as ws:
        snap = ws.receive_json()
        assert snap["type"] == "snapshot"
        assert snap["logs"][0]["tail"] == ["a", "b"]
        import time

        for _ in range(50):  # attende la sottoscrizione
            if publisher.pubsub_numsub(f"case:{case_id}:events")[0][1]:
                break
            time.sleep(0.05)
        publisher.publish(f"case:{case_id}:events", json.dumps({"type": "log", "lines": ["x"]}))
        assert ws.receive_json() == {"type": "log", "lines": ["x"]}


def test_websocket_requires_api_key_when_configured(monkeypatch, case_id):
    monkeypatch.setattr(jobs.settings, "api_key", "segreta")
    with client.websocket_connect(f"/api/jobs/case/{case_id}/ws") as ws:
        ws.send_json({"type": "auth", "api_key": "sbagliata"})
        with pytest.raises(Exception):
            ws.receive_json()


def test_clone_resets_run_history(fake, case_id):
    client.post("/api/jobs/run", json={"case_id": case_id})
    clone = client.post(f"/api/cases/{case_id}/clone?new_name=copia").json()
    assert clone["runs"] == [] and clone["last_job_id"] is None


def test_config_save_and_delete_blocked_while_job_running(fake, case_id, monkeypatch):
    monkeypatch.setattr(cases_router, "ensure_case_free", jobs.ensure_case_free)
    fake.redis.set(f"lock:case:{case_id}", "x")
    cfg = client.get(f"/api/cases/{case_id}").json()["config"]
    assert client.post(f"/api/cases/{case_id}/config", json=cfg).status_code == 409
    assert client.delete(f"/api/cases/{case_id}").status_code == 409


def test_file_writes_blocked_while_job_running(fake, case_id):
    """Il lock copriva solo POST /config e DELETE /cases/{id}: l'editor dei
    dizionari, l'upload e la delete potevano riscrivere system/*, 0/* o
    constant/polyMesh sotto un solver in corso."""
    fake.redis.set(f"lock:case:{case_id}", "x")

    assert (
        client.put(f"/api/files/{case_id}/text/config.json", json={"content": "{}"}).status_code
        == 409
    )
    assert (
        client.post(
            f"/api/files/{case_id}/upload/x.stl",
            files={"file": ("x.stl", b"solid x\nendsolid x\n", "application/octet-stream")},
        ).status_code
        == 409
    )
    assert client.delete(f"/api/files/{case_id}/delete/system/controlDict").status_code == 409

    # ui_state.json non e' letto da OpenFOAM: l'autosave del wizard resta permesso
    assert (
        client.put(f"/api/files/{case_id}/text/ui_state.json", json={"content": "{}"}).status_code
        == 200
    )
    # le letture restano permesse
    assert client.get(f"/api/files/{case_id}/text/config.json").status_code == 200


def test_geometry_repair_blocked_while_job_running(fake, case_id):
    """analyze con repair=true riscrive l'STL in place: con un job in corso
    snappyHexMesh potrebbe leggerlo a meta' scrittura."""
    import trimesh

    tri = jobs.settings.cases_root / case_id / "constant/triSurface"
    tri.mkdir(parents=True, exist_ok=True)
    trimesh.creation.box(extents=[2, 1, 1]).export(str(tri / "body.stl"))

    body = {"stl_file": "body.stl", "repair": True}
    fake.redis.set(f"lock:case:{case_id}", "x")

    assert client.post(f"/api/geometry/{case_id}/analyze", json=body).status_code == 409
    # la sola analisi e' in lettura: resta disponibile
    assert (
        client.post(f"/api/geometry/{case_id}/analyze", json={**body, "repair": False}).status_code
        == 200
    )


def test_cancelled_run_is_reported_as_cancelled_not_failed(fake, case_id, monkeypatch):
    """Il cancel e' cooperativo: il worker ferma il process group e solleva,
    quindi Celery chiude il task in FAILURE. Senza il marcatore Redis un
    annullamento volontario appariva come errore in dashboard."""

    class FakeResult:  # AsyncResult vero richiederebbe un Redis raggiungibile
        state = "FAILURE"
        info = {"step": "simpleFoam"}
        date_done = None

    monkeypatch.setattr(jobs.celery_app, "AsyncResult", lambda job_id: FakeResult())

    client.post("/api/jobs/run", json={"case_id": case_id})
    fake.redis.set("cancelled:job-abc", "1")

    run = client.get(f"/api/jobs/case/{case_id}/runs").json()["runs"][0]
    assert run["id"] == "job-abc"
    assert run["status"] == "cancelled"

    assert client.get("/api/jobs/job-abc").json()["cancelled"] is True


def test_map_run_status_uses_cancel_marker():
    assert jobs._map_run_status("FAILURE", "run", "simpleFoam") == "failed"
    assert jobs._map_run_status("FAILURE", "run", "simpleFoam", cancelled=True) == "cancelled"
    assert jobs._map_run_status("SUCCESS", "run", None) == "completed"


def test_job_launch_rate_limit_returns_429(fake, case_id, monkeypatch):
    monkeypatch.setattr(jobs.settings, "job_rate_limit_per_minute", 1)

    assert client.post("/api/jobs/run", json={"case_id": case_id}).status_code == 200
    assert client.post("/api/jobs/run", json={"case_id": case_id}).status_code == 429


def test_delete_run_removes_history_entry(fake, case_id, monkeypatch):
    class Done:
        state = "SUCCESS"
        info = None
        date_done = None

    monkeypatch.setattr(jobs.celery_app, "AsyncResult", lambda job_id: Done())
    client.post("/api/jobs/run", json={"case_id": case_id})
    # il job in questo test e' simulato come gia' terminato: il worker avrebbe
    # sostituito il marcatore "queued" col proprio token e poi rilasciato il
    # lock. Qui nessun worker gira, quindi lo rimuoviamo a mano.
    fake.redis.delete(f"lock:case:{case_id}")

    r = client.delete(f"/api/jobs/case/{case_id}/runs/job-abc")
    assert r.status_code == 200

    meta = json.loads((jobs.settings.cases_root / case_id / "case.json").read_text())
    assert meta["runs"] == [] and meta["last_job_id"] is None


def test_delete_running_run_returns_409(fake, case_id, monkeypatch):
    class Running:
        state = "STARTED"
        info = {"step": "simpleFoam"}
        date_done = None

    monkeypatch.setattr(jobs.celery_app, "AsyncResult", lambda job_id: Running())
    client.post("/api/jobs/run", json={"case_id": case_id})

    r = client.delete(f"/api/jobs/case/{case_id}/runs/job-abc")
    assert r.status_code == 409
    meta = json.loads((jobs.settings.cases_root / case_id / "case.json").read_text())
    assert len(meta["runs"]) == 1


def test_delete_unknown_run_returns_404(fake, case_id):
    assert client.delete(f"/api/jobs/case/{case_id}/runs/nope").status_code == 404


def test_list_cases_filters_by_solver_and_status(case_id):
    r = client.get("/api/cases/", params={"solver": "interFoam"}).json()
    assert all(i["solver"] == "interFoam" for i in r["items"])

    r = client.get("/api/cases/", params={"status": "draft"}).json()
    assert r["items"] and all(i["status"] == "draft" for i in r["items"])

    r = client.get("/api/cases/", params={"updated_after": "2999-01-01T00:00:00Z"}).json()
    assert r["items"] == []


def test_health_reports_version_and_redis(monkeypatch):
    r = client.get("/api/health").json()
    assert r["version"] == "5.1.0" and r["redis"] in (True, False)


def test_residuals_use_initial_not_final(tmp_path):
    from app.residuals import parse_openfoam_log

    log = tmp_path / "log.simpleFoam"
    log.write_text(
        "Solving for p, Initial residual = 0.9, Final residual = 0.001, No Iterations 4\n"
        "Solving for p, Initial residual = 0.5, Final residual = 0.001, No Iterations 4\n"
    )
    assert parse_openfoam_log(log) == {"p": [0.9, 0.5]}


def test_dispatch_keeps_case_locked_until_worker_starts(fake, case_id):
    response = client.post("/api/jobs/run", json={"case_id": case_id})

    assert response.status_code == 200
    assert fake.redis.exists(f"lock:case:{case_id}") == 1
    assert client.post("/api/jobs/run", json={"case_id": case_id}).status_code == 409
    assert (
        client.put(
            f"/api/files/{case_id}/text/system/controlDict", json={"content": "x"}
        ).status_code
        == 409
    )


def test_terminal_command_keeps_case_locked_while_queued(fake, case_id, monkeypatch):
    monkeypatch.setattr(jobs.settings, "enable_terminal", True)

    response = client.post("/api/terminal/exec", json={"case_id": case_id, "command": "ls"})

    assert response.status_code == 200
    assert fake.redis.exists(f"lock:case:{case_id}") == 1
    assert client.post("/api/jobs/run", json={"case_id": case_id}).status_code == 409
    assert client.delete(f"/api/cases/{case_id}").status_code == 409


def test_cancel_queued_job_releases_case(fake, case_id):
    response = client.post("/api/jobs/run", json={"case_id": case_id})
    job_id = response.json()["job_id"]
    assert fake.redis.exists(f"lock:case:{case_id}") == 1

    assert client.post(f"/api/jobs/{job_id}/cancel").status_code == 200
    assert fake.redis.exists(f"lock:case:{case_id}") == 0
    # il caso torna davvero prenotabile
    assert client.post("/api/jobs/run", json={"case_id": case_id}).status_code == 200

    meta = json.loads((jobs.settings.cases_root / case_id / "case.json").read_text())
    first = meta["runs"][0]
    assert first["status"] == "cancelled"
    assert "prima dell'avvio" in first["error"]


def test_failed_dispatch_releases_queued_marker(fake, case_id, monkeypatch):
    def boom(*args, **kwargs):
        raise RuntimeError("broker giu'")

    monkeypatch.setattr(jobs.celery_app, "send_task", boom)

    with pytest.raises(RuntimeError):
        client.post("/api/jobs/run", json={"case_id": case_id})

    assert fake.redis.exists(f"lock:case:{case_id}") == 0


def test_persisted_terminal_status_survives_missing_redis_meta(fake, case_id, monkeypatch):
    client.post("/api/jobs/run", json={"case_id": case_id})
    meta_file = jobs.settings.cases_root / case_id / "case.json"
    meta = json.loads(meta_file.read_text())
    meta["runs"][0].update(
        status="completed",
        finished_at="2026-12-16T10:00:00Z",
        error=None,
    )
    meta_file.write_text(json.dumps(meta))

    def no_async_result(job_id):
        raise AssertionError("AsyncResult non deve essere letto con esito persistito")

    monkeypatch.setattr(jobs.celery_app, "AsyncResult", no_async_result)
    run = client.get(f"/api/jobs/case/{case_id}/runs").json()["runs"][0]
    assert run["status"] == "completed"
    assert run["finished_at"] == "2026-12-16T10:00:00Z"
    assert run["error"] is None


def test_delete_expired_run_works_with_missing_meta(fake, case_id, monkeypatch):
    client.post("/api/jobs/run", json={"case_id": case_id})
    # Redis perso/flush: il result backend non ha piu' il meta del job.
    fake.redis.flushall()

    class StalePending:
        state = "PENDING"
        info = None
        date_done = None

    monkeypatch.setattr(jobs.celery_app, "AsyncResult", lambda job_id: StalePending())
    response = client.delete(f"/api/jobs/case/{case_id}/runs/job-abc")
    assert response.status_code == 200
    meta = json.loads((jobs.settings.cases_root / case_id / "case.json").read_text())
    assert meta["runs"] == []


def test_reconcile_marks_lost_run_failed(fake, case_id):
    client.post("/api/jobs/run", json={"case_id": case_id})
    fake.redis.flushall()  # nessun meta Celery e nessun lock: job perso

    changed = jobs.reconcile_run_history()
    assert any(item["job_id"] == "job-abc" for item in changed)

    entry = json.loads((jobs.settings.cases_root / case_id / "case.json").read_text())["runs"][0]
    assert entry["status"] == "failed"
    assert "scaduto o perso" in entry["error"]
    run = client.get(f"/api/jobs/case/{case_id}/runs").json()["runs"][0]
    assert run["status"] == "failed"


def test_reconcile_copies_terminal_celery_meta(fake, case_id):
    client.post("/api/jobs/run", json={"case_id": case_id})
    backend = jobs.celery_app.backend
    prefix = backend.task_keyprefix
    if isinstance(prefix, bytes):
        prefix = prefix.decode()
    fake.redis.set(
        f"{prefix}job-abc",
        json.dumps(
            {
                "status": "SUCCESS",
                "result": {"status": "completed", "case_id": case_id},
                "date_done": "2026-12-16 10:00:00.000000",
            }
        ),
    )

    changed = jobs.reconcile_run_history()
    assert any(item["status"] == "completed" for item in changed)
    entry = json.loads((jobs.settings.cases_root / case_id / "case.json").read_text())["runs"][0]
    assert entry["status"] == "completed"
    assert entry["finished_at"] == "2026-12-16T10:00:00Z"


def test_reconcile_keeps_queued_run_active(fake, case_id):
    client.post("/api/jobs/run", json={"case_id": case_id})
    changed = jobs.reconcile_run_history()
    assert changed == []
    entry = json.loads((jobs.settings.cases_root / case_id / "case.json").read_text())["runs"][0]
    assert "status" not in entry


def test_record_run_indexes_job_and_delete_removes_it(fake, case_id, monkeypatch):
    client.post("/api/jobs/run", json={"case_id": case_id})
    assert jobs.lookup_job_case("job-abc") == case_id

    class Done:
        state = "SUCCESS"
        info = None
        date_done = None

    monkeypatch.setattr(jobs.celery_app, "AsyncResult", lambda job_id: Done())
    fake.redis.delete(f"lock:case:{case_id}")
    assert client.delete(f"/api/jobs/case/{case_id}/runs/job-abc").status_code == 200
    assert jobs.lookup_job_case("job-abc") is None


def test_find_case_for_job_uses_redis_index_without_scanning(fake, case_id, monkeypatch):
    from app import security

    client.post("/api/jobs/run", json={"case_id": case_id})
    monkeypatch.setattr(
        Path,
        "iterdir",
        lambda self: (_ for _ in ()).throw(AssertionError("scansione non attesa")),
    )
    assert security.find_case_for_job("job-abc") == case_id


def test_find_case_for_job_falls_back_and_repopulates_index(fake, case_id):
    from app import security

    client.post("/api/jobs/run", json={"case_id": case_id})
    fake.redis.delete(jobs.JOB_CASE_INDEX_KEY)
    assert jobs.lookup_job_case("job-abc") is None
    assert security.find_case_for_job("job-abc") == case_id
    assert jobs.lookup_job_case("job-abc") == case_id


def test_list_cases_cache_avoids_repeated_disk_reads(fake, case_id, monkeypatch):
    from pathlib import Path

    assert client.get("/api/cases/").status_code == 200

    def fail_read(*args, **kwargs):
        raise AssertionError("case.json riletto nonostante la cache")

    monkeypatch.setattr(Path, "read_text", fail_read)
    response = client.get("/api/cases/")
    assert response.status_code == 200
    assert any(item["id"] == case_id for item in response.json()["items"])


def test_list_cases_cache_reloads_when_case_changes(fake, case_id, monkeypatch):
    from app.fsutil import write_text_atomic

    meta_file = jobs.settings.cases_root / case_id / "case.json"
    meta = json.loads(meta_file.read_text())
    meta["name"] = "Nome aggiornato"
    write_text_atomic(meta_file, json.dumps(meta))

    response = client.get("/api/cases/")
    assert response.status_code == 200
    item = next(i for i in response.json()["items"] if i["id"] == case_id)
    assert item["name"] == "Nome aggiornato"


def test_job_status_reports_mapped_status_and_kind(fake, case_id, monkeypatch):
    class Running:
        state = "RUNNING"
        info = {"step": "snappyHexMesh"}

    monkeypatch.setattr(jobs.celery_app, "AsyncResult", lambda job_id: Running())
    launched = client.post("/api/jobs/mesh", json={"case_id": case_id})
    job_id = launched.json()["job_id"]

    data = client.get(f"/api/jobs/{job_id}").json()
    assert data["status"] == "meshing"
    assert data["kind"] == "mesh"
    assert jobs._map_run_status("RUNNING", "run", None) == "running"
    assert jobs._map_run_status("PENDING", "mesh", None) == "queued"
