import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import math

import numpy as np
import pytest
import trimesh
from app.geometry_analysis import (
    FlowInputs,
    analyze_stl,
    recommend_turbulence,
    safe_location_in_mesh,
    wall_distance_first_cell,
)
from app.main import app
from app.models import CaseConfig, MeshSettings
from fastapi.testclient import TestClient

client = TestClient(app)


@pytest.fixture
def box_stl(tmp_path):
    p = tmp_path / "body.stl"
    trimesh.creation.box(extents=[4, 2, 1.5]).export(str(p))
    return p


def test_metrics_and_reynolds(box_stl):
    r = analyze_stl(box_stl, FlowInputs(velocity=20, nu=1.5e-5))
    assert r["metrics"]["characteristic_length"] == pytest.approx(4)
    assert r["metrics"]["frontal_area"] == pytest.approx(3.0, rel=1e-3)
    assert r["metrics"]["volume"] == pytest.approx(12.0)
    assert r["flow"]["reynolds"] == pytest.approx(20 * 4 / 1.5e-5)
    assert r["flow"]["regime"] == "turbulent"
    assert r["flow"]["turbulence_model"] == "kOmegaSST"


def test_low_reynolds_suggests_laminar(box_stl):
    r = analyze_stl(box_stl, FlowInputs(velocity=0.001, nu=1e-6))
    assert r["flow"]["laminar"] is True


def test_first_cell_height_is_physical():
    # aria, U=20, L=4: y(y+=1) ~ 1e-5..1e-4 m ; y+=30 e' 30x piu' grande
    re = 20 * 4 / 1.5e-5
    y1 = wall_distance_first_cell(re, 20, 1.5e-5, 1)
    assert 5e-6 < y1 < 2e-4
    assert wall_distance_first_cell(re, 20, 1.5e-5, 30) == pytest.approx(30 * y1)


def test_suggested_location_is_inside_domain_and_outside_geometry(box_stl):
    r = analyze_stl(box_stl, FlowInputs())
    s = r["suggested"]
    loc = np.array(s["location_in_mesh"])
    assert np.all(loc > s["domain_min"]) and np.all(loc < s["domain_max"])
    b = r["metrics"]["bounding_box"]
    assert not (np.all(loc >= b["min"]) and np.all(loc <= b["max"]))


def test_suggestion_passes_mesh_settings_validation(box_stl):
    """Il suggerimento deve essere accettato dal validatore del modello:
    era il (0,0,0) fisso del frontend la causa dei meshing errors."""
    s = analyze_stl(box_stl, FlowInputs())["suggested"]
    MeshSettings(
        mesh_type="snappyHexMesh",
        stl_file="body.stl",
        domain_min=s["domain_min"],
        domain_max=s["domain_max"],
        location_in_mesh=s["location_in_mesh"],
        cells=s["cells"],
    )


def test_millimetre_geometry_is_flagged(tmp_path):
    p = tmp_path / "mm.stl"
    trimesh.creation.box(extents=[4000, 2000, 1500]).export(str(p))
    assert any("millimetri" in w for w in analyze_stl(p, FlowInputs())["warnings"])


def test_open_surface_is_flagged_and_repaired(tmp_path):
    m = trimesh.creation.box(extents=[1, 1, 1])
    m.update_faces(np.arange(len(m.faces)) != 0)  # buco: una faccia in meno
    p = tmp_path / "open.stl"
    m.export(str(p))
    r = analyze_stl(p, FlowInputs())
    assert r["metrics"]["watertight"] is False
    assert any("non e' chiusa" in w for w in r["warnings"])

    fixed = analyze_stl(p, FlowInputs(), repair=True)
    assert fixed["repair"]["applied"] and fixed["metrics"]["watertight"]
    assert (tmp_path / ".original" / "open.stl").exists()  # originale conservato


def test_garbage_file_raises_value_error(tmp_path):
    p = tmp_path / "x.stl"
    p.write_text("non e' una mesh")
    with pytest.raises(Exception):
        analyze_stl(p, FlowInputs())


def test_endpoint_roundtrip_and_traversal():
    cid = client.post("/api/cases/", json={"name": "g"}).json()["id"]
    from app.config import settings

    tri = settings.cases_root / cid / "constant/triSurface"
    tri.mkdir(parents=True, exist_ok=True)
    trimesh.creation.box(extents=[2, 1, 1]).export(str(tri / "b.stl"))

    r = client.post(f"/api/geometry/{cid}/analyze", json={"stl_file": "b.stl", "velocity": 10})
    assert r.status_code == 200 and r.json()["flow"]["reynolds"] > 0
    # un path con ../ viene ridotto al solo nome file
    assert (
        client.post(f"/api/geometry/{cid}/analyze", json={"stl_file": "../../x.stl"}).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/geometry/{cid}/analyze", json={"stl_file": "b.stl", "velocity": -1}
        ).status_code
        == 422
    )
