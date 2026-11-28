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
