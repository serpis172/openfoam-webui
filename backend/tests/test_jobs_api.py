"""API dei job: validazione prima dell'accodamento e semantica di cancel.

Questi due comportamenti non avevano test: la validazione di config.json
e' l'ultima barriera prima che un caso rotto finisca in coda, e cancel
deve fermare il process group OpenFOAM nel worker, non il task Celery
(revoke con terminate=True lascerebbe il solver orfano a bruciare CPU).

Celery e Redis sono finti: qui si verifica il contratto dell'API, non
l'esecuzione reale, che copre l'integration suite con OpenFOAM.
"""

import json
import os
import tempfile
from types import SimpleNamespace

os.environ["DATA_ROOT"] = tempfile.mkdtemp()
os.environ["REDIS_URL"] = "redis://localhost:6379/0"

from fastapi.testclient import TestClient

from app.celery_app import celery_app
from app.config import settings
from app.main import app
from app.routers import jobs as jobs_router

client = TestClient(app)


def make_case(name: str = "Caso job") -> str:
    response = client.post("/api/cases/", json={"name": name, "solver": "simpleFoam"})
    assert response.status_code == 200
    return response.json()["id"]


def case_file(case_id: str, name: str):
    return settings.cases_root / case_id / name


class FakeTask:
    id = "job-1234"


class FakeCelery:
    def __init__(self):
        self.sent: list[tuple[str, list[str]]] = []
        self.revoked: list[tuple[str, dict]] = []
        self.control = SimpleNamespace(revoke=self._revoke)

    def send_task(self, name, args):
        self.sent.append((name, list(args)))
        return FakeTask()

    def _revoke(self, job_id, **kwargs):
        self.revoked.append((job_id, kwargs))


def test_run_rejects_broken_config_before_queueing(monkeypatch):
    case_id = make_case()
    case_file(case_id, "config.json").write_text("{ non json")

    celery = FakeCelery()
    monkeypatch.setattr(jobs_router, "celery_app", celery)

    response = client.post("/api/jobs/run", json={"case_id": case_id})

    assert response.status_code == 400
    assert "JSON valido" in response.json()["detail"]
    # Nessun job deve essere partito: il caso non e' eseguibile.
    assert celery.sent == []


def test_run_rejects_boundary_condition_on_missing_patch(monkeypatch):
    case_id = make_case()
    path = case_file(case_id, "config.json")
    config = json.loads(path.read_text())
    config["boundaries"][0]["name"] = "patch_inesistente"
    path.write_text(json.dumps(config))

    celery = FakeCelery()
    monkeypatch.setattr(jobs_router, "celery_app", celery)

    response = client.post("/api/jobs/run", json={"case_id": case_id})

    assert response.status_code == 400
    detail = response.json()["detail"]
    assert "patch_inesistente" in detail
    assert "inlet" in detail  # elenca le patch realmente disponibili
    assert celery.sent == []


def test_run_queues_the_task_and_records_the_history(monkeypatch):
    case_id = make_case()
    celery = FakeCelery()
    monkeypatch.setattr(jobs_router, "celery_app", celery)

    response = client.post("/api/jobs/run", json={"case_id": case_id, "processors": 2})

    assert response.status_code == 200
    assert response.json()["job_id"] == FakeTask.id
    assert celery.sent == [("tasks.run_openfoam_case", [case_id])]

    meta = json.loads(case_file(case_id, "case.json").read_text())
    assert meta["last_job_id"] == FakeTask.id
    assert meta["runs"][-1]["kind"] == "run"
    assert meta["runs"][-1]["processors"] == 2

    # Il numero di processori scelto nella run finisce in config.json,
    # cosi' il worker non riparte con quello vecchio.
    config = json.loads(case_file(case_id, "config.json").read_text())
    assert config["mesh"]["processors"] == 2


def test_mesh_endpoint_queues_only_the_meshing(monkeypatch):
    case_id = make_case()
    celery = FakeCelery()
    monkeypatch.setattr(jobs_router, "celery_app", celery)

    response = client.post("/api/jobs/mesh", json={"case_id": case_id})

    assert response.status_code == 200
    assert celery.sent == [("tasks.generate_mesh_only", [case_id])]

    meta = json.loads(case_file(case_id, "case.json").read_text())
    assert meta["runs"][-1]["kind"] == "mesh"


def test_run_unknown_case_is_404():
    response = client.post("/api/jobs/run", json={"case_id": "caso-inesistente"})
    assert response.status_code == 404


def test_cancel_sets_the_worker_flag_and_does_not_terminate(monkeypatch):
    """Il cancel deve passare dal flag Redis letto dal worker.

    revoke(terminate=True) ucciderebbe il processo Celery lasciando vivo
    il gruppo OpenFOAM: il flag e' l'unico modo per fermare anche il
    solver, quindi il revoke deve restare senza terminate.
    """

    class FakeRedis:
        def __init__(self):
            self.calls: list[tuple[str, int, str]] = []

        def setex(self, key, ttl, value):
            self.calls.append((key, ttl, value))

    fake_redis = FakeRedis()
    celery = FakeCelery()
    monkeypatch.setattr(jobs_router, "redis_client", lambda: fake_redis)
    monkeypatch.setattr(jobs_router, "celery_app", celery)

    response = client.post("/api/jobs/job-abcd/cancel")

    assert response.status_code == 200
    assert response.json()["status"] == "cancel_requested"

    key, ttl, value = fake_redis.calls[0]
    assert key == "cancel:job-abcd"
    assert ttl > 0
    assert value == "1"

    job_id, kwargs = celery.revoked[0]
    assert job_id == "job-abcd"
    assert kwargs.get("terminate") is not True


def test_celery_app_is_the_one_under_test():
    # Se un refactor cambiasse l'import in jobs.py, monkeypatch sopra
    # resterebbe silenziosamente inefficace: questo ancoraggio lo rende
    # rumoroso.
    assert jobs_router.celery_app is celery_app


class FakeAsyncResult:
    def __init__(self, state: str):
        self.state = state


def test_delete_run_removes_only_the_history_entry(monkeypatch):
    """Rimuovere una run non deve toccare i file: lo storico e' solo
    case.json. Una run conclusa sparisce, le altre restano."""

    case_id = make_case()
    path = case_file(case_id, "case.json")
    meta = json.loads(path.read_text())
    meta["runs"] = [
        {"job_id": "job-old", "kind": "run", "processors": 1, "dispatched_at": "2026-01-01T00:00:00Z"},
        {"job_id": "job-new", "kind": "run", "processors": 2, "dispatched_at": "2026-01-02T00:00:00Z"},
    ]
    meta["last_job_id"] = "job-new"
    path.write_text(json.dumps(meta))

    monkeypatch.setattr(
        jobs_router.celery_app,
        "AsyncResult",
        lambda job_id: FakeAsyncResult("SUCCESS"),
    )

    response = client.delete(f"/api/jobs/case/{case_id}/runs/job-new")

    assert response.status_code == 200
    meta = json.loads(path.read_text())
    assert [run["job_id"] for run in meta["runs"]] == ["job-old"]
    # last_job_id segue lo storico invece di puntare a una run sparita.
    assert meta["last_job_id"] == "job-old"


def test_delete_run_refuses_while_the_job_is_running(monkeypatch):
    case_id = make_case()
    path = case_file(case_id, "case.json")
    meta = json.loads(path.read_text())
    meta["runs"] = [{"job_id": "job-live", "kind": "run", "processors": 1}]
    path.write_text(json.dumps(meta))

    monkeypatch.setattr(
        jobs_router.celery_app,
        "AsyncResult",
        lambda job_id: FakeAsyncResult("STARTED"),
    )

    response = client.delete(f"/api/jobs/case/{case_id}/runs/job-live")

    assert response.status_code == 409
    assert "annulla" in response.json()["detail"]


def test_delete_unknown_run_is_404(monkeypatch):
    case_id = make_case()

    monkeypatch.setattr(
        jobs_router.celery_app,
        "AsyncResult",
        lambda job_id: FakeAsyncResult("SUCCESS"),
    )

    assert client.delete(f"/api/jobs/case/{case_id}/runs/nope").status_code == 404


def test_thumbnail_is_served_when_the_run_left_one():
    case_id = make_case()
    path = case_file(case_id, "postProcessing/thumbnail.png")
    path.parent.mkdir(parents=True, exist_ok=True)
    # Un PNG non serve davvero: l'endpoint restituisce il file, non lo
    # interpreta. Basta che i byte tornino identici.
    path.write_bytes(b"\x89PNG\r\n\x1a\nthumb")

    response = client.get(f"/api/jobs/case/{case_id}/thumbnail")

    assert response.status_code == 200
    assert response.headers["content-type"] == "image/png"
    assert response.headers["cache-control"] == "no-store"
    assert response.content.startswith(b"\x89PNG")


def test_thumbnail_is_404_before_a_run():
    case_id = make_case()

    response = client.get(f"/api/jobs/case/{case_id}/thumbnail")

    assert response.status_code == 404
    assert "anteprima" in response.json()["detail"].lower()


def test_case_list_marks_whether_a_thumbnail_exists():
    case_id = make_case()
    before = client.get("/api/cases/").json()["items"]

    assert all(item["thumbnail"] is False for item in before if item["id"] == case_id)

    thumb = case_file(case_id, "postProcessing/thumbnail.png")
    thumb.parent.mkdir(parents=True, exist_ok=True)
    thumb.write_bytes(b"\x89PNG\r\n\x1a\nthumb")

    after = client.get("/api/cases/").json()["items"]
    marked = next(item for item in after if item["id"] == case_id)
    assert marked["thumbnail"] is True
