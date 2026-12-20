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

import pytest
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


def test_geometry_upload_rejects_step_extension():
    case_id = create_case("geom ext")
    response = client.post(
        f"/api/files/{case_id}/upload/constant/triSurface/model.step",
        files={"file": ("model.step", b"solid step", "application/octet-stream")},
    )
    assert response.status_code in (400, 422)
    assert response.json()["code"] == "geometry.extension"


def test_forces_defaults_come_dal_caso_anche_nel_pdf():
    import trimesh

    case_id = create_case("forze reference")
    case_dir = settings.cases_root / case_id
    target = case_dir / "constant/triSurface/box.stl"
    target.parent.mkdir(parents=True, exist_ok=True)
    trimesh.creation.box(extents=[2.0, 3.0, 4.0]).export(str(target))

    config_path = case_dir / "config.json"
    config = json.loads(config_path.read_text()) if config_path.is_file() else {}
    config.setdefault("physics", {}).update({"velocity": [20.0, 0.0, 0.0], "rho": 1.2})
    for fo in config.get("function_objects") or []:
        if isinstance(fo, dict) and fo.get("type") == "forces":
            fo["rho"] = 1.2
    config.setdefault("mesh", {})["stl_file"] = "box.stl"
    config_path.write_text(json.dumps(config))

    response = client.get(f"/api/jobs/case/{case_id}/forces")
    assert response.status_code == 200
    refs = response.json()["reference"]
    assert refs["velocity"] == pytest.approx(20.0)
    assert refs["rho"] == pytest.approx(1.2)
    assert refs["area"] == pytest.approx(12.0, rel=1e-3)
    assert refs["chord"] == pytest.approx(2.0, rel=1e-3)

    explicit = client.get(
        f"/api/jobs/case/{case_id}/forces", params={"area": 2.5, "chord": 0.5}
    )
    assert explicit.json()["reference"]["area"] == pytest.approx(2.5)
    assert explicit.json()["reference"]["chord"] == pytest.approx(0.5)
    assert client.get(f"/api/jobs/case/{case_id}/forces", params={"area": 0}).status_code == 422
    assert (
        client.get(f"/api/jobs/case/{case_id}/forces", params={"drag_axis": "w"}).json()["code"]
        == "forces.invalid_axis"
    )

    pdf = client.get(f"/api/jobs/case/{case_id}/report/export")
    assert pdf.status_code == 200
    assert b"Riferimenti forze" in pdf.content
    assert b"A=12" in pdf.content
    assert b"corda=2" in pdf.content


def test_geometry_repair_rispetta_il_lock_del_caso(monkeypatch):
    from contextlib import contextmanager

    import app.routers.cases as cases_router
    from app.errors import ApiError

    @contextmanager
    def busy(*_args, **_kwargs):
        raise ApiError(409, "case.busy", "Simulazione già in corso su questo caso")
        yield

    monkeypatch.setattr(cases_router, "case_write_lock", busy)
    case_id = create_case("repair lock")

    response = client.post(f"/api/cases/{case_id}/geometry/repair")

    assert response.status_code == 409
    assert response.json()["code"] == "case.busy"


def test_corrupt_case_json_is_a_clear_500():
    case_id = create_case()
    (settings.cases_root / case_id / "case.json").write_text("{rotto")

    response = client.get(f"/api/cases/{case_id}")

    assert response.status_code == 500
    assert "case.json" in response.json()["detail"]
