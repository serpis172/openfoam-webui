"""Un caso con file scritti a mano non deve diventare inapribile."""

import json

from fastapi.testclient import TestClient

from app.config import settings
from app.main import app

client = TestClient(app)


def _create(name: str) -> str:
    response = client.post("/api/cases/", json={"name": name, "solver": "simpleFoam"})
    assert response.status_code == 200
    return response.json()["id"]


def test_broken_config_does_not_hide_the_case():
    case_id = _create("Caso config rotto")
    (settings.cases_root / case_id / "config.json").write_text("{ questo non e' json")

    response = client.get(f"/api/cases/{case_id}")

    assert response.status_code == 200
    body = response.json()
    assert body["config"] == {}
    assert "config.json" in body["config_error"]


def test_clone_does_not_inherit_runs_or_lock():
    case_id = _create("Caso da clonare")
    case_dir = settings.cases_root / case_id

    case_json = case_dir / "case.json"
    meta = json.loads(case_json.read_text())
    meta["runs"] = [{"job_id": "vecchio-job", "kind": "run"}]
    case_json.write_text(json.dumps(meta))
    (case_dir / ".mesh_lock").write_text("stale")

    response = client.post(f"/api/cases/{case_id}/clone", params={"new_name": "Clone"})

    assert response.status_code == 200
    clone_id = response.json()["id"]
    clone_dir = settings.cases_root / clone_id

    clone_meta = json.loads((clone_dir / "case.json").read_text())
    assert "runs" not in clone_meta
    assert clone_meta["last_job_id"] is None
    assert not (clone_dir / ".mesh_lock").exists()
