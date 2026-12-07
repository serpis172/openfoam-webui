"""Report del worker letti dall'API: un JSON troncato non deve fare 500.

``report.json`` e ``mesh_report.json`` li scrive il worker. Prima della
scrittura atomica (e dopo un job ucciso a meta') il file poteva restare
troncato: l'endpoint faceva ``json.loads(read_text())`` senza try/except,
quindi la pagina Risultati riceveva un 500 opaco.
"""
import json
import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.config import settings
from app.main import app
from fastapi.testclient import TestClient

client = TestClient(app)


def create_case(name="caso report"):
    return client.post(
        "/api/cases/", json={"name": name, "solver": "simpleFoam"}
    ).json()["id"]


def post_file(case_id, name, content):
    path = settings.cases_root / case_id / "postProcessing" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content)
    return path


def test_valid_report_is_returned():
    case_id = create_case()
    post_file(case_id, "report.json", json.dumps({"solver": "simpleFoam"}))

    data = client.get(f"/api/jobs/case/{case_id}/report").json()

    assert data["report"]["solver"] == "simpleFoam"
    assert "error" not in data


def test_truncated_report_answers_200_with_an_error_instead_of_500():
    case_id = create_case()
    post_file(case_id, "report.json", '{"solver": "simpleFoam", ')

    response = client.get(f"/api/jobs/case/{case_id}/report")

    assert response.status_code == 200
    assert response.json()["report"] is None
    assert "non leggibile" in response.json()["error"]


def test_truncated_mesh_report_answers_200_with_an_error():
    case_id = create_case()
    post_file(case_id, "mesh_report.json", "")

    response = client.get(f"/api/jobs/case/{case_id}/mesh-report")

    assert response.status_code == 200
    assert response.json()["mesh_report"] is None
    assert "non leggibile" in response.json()["error"]


def test_missing_reports_are_null_without_error():
    case_id = create_case()

    assert client.get(f"/api/jobs/case/{case_id}/report").json() == {
        "case_id": case_id,
        "report": None,
    }
    assert client.get(f"/api/jobs/case/{case_id}/mesh-report").json()["mesh_report"] is None


def test_corrupt_case_json_is_a_clear_500():
    case_id = create_case()
    (settings.cases_root / case_id / "case.json").write_text("{rotto")

    response = client.get(f"/api/cases/{case_id}")

    assert response.status_code == 500
    assert "case.json" in response.json()["detail"]
