import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import numpy as np
import pytest
import pyvista as pv
from app import results_service as rs
from app.config import settings
from app.main import app
from fastapi.testclient import TestClient

client = TestClient(app)


def _field_mesh():
    g = pv.ImageData(dimensions=(12, 8, 8), spacing=(0.5, 0.5, 0.5)).cast_to_unstructured_grid()
    g.cell_data["p"] = np.asarray(g.cell_centers().points)[:, 0]  # gradiente in x
    g.cell_data["U"] = np.tile([2.0, 0.0, 0.0], (g.n_cells, 1))  # flusso uniforme +x
    return g


@pytest.fixture
def case_id():
    cid = client.post("/api/cases/", json={"name": "r"}).json()["id"]
    for t in (2, 10, 100):  # ordine numerico, non lessicografico
        d = settings.cases_root / cid / "VTK" / f"case_{t}"
        d.mkdir(parents=True)
        _field_mesh().save(str(d / "internal.vtu"))
    return cid


def test_times_sorted_numerically(case_id):
    t = client.get(f"/api/results/{case_id}/times").json()["times"]
    assert [x["time"] for x in t] == [2, 10, 100]


def test_fields_report_ranges_and_vector_magnitude(case_id):
    f = client.get(f"/api/results/{case_id}/fields").json()
    names = {x["name"]: x for x in f["fields"]}
    assert names["U"]["type"] == "vector" and names["U"]["max"] == pytest.approx(2.0)
    assert names["p"]["max"] > names["p"]["min"]
    assert f["time"]["time"] == 100  # default: ultimo


def _decode(resp):
    assert resp.status_code == 200, resp.text
    return rs.decode(resp.content)


def test_surface_is_valid_triangle_buffer(case_id):
    h, b = _decode(client.get(f"/api/results/{case_id}/surface"))
    assert h["kind"] == "surface" and len(b["indices"]) % 3 == 0
    assert b["indices"].max() < h["n_points"]
    assert "p" in h["fields"] and h["fields"]["U"]["max"] == pytest.approx(2.0)


@pytest.mark.parametrize("normal", ["x", "y", "z"])
def test_slice_lies_on_plane(case_id, normal):
    h, b = _decode(client.get(f"/api/results/{case_id}/slice?normal={normal}&position=0.5"))
    pos = b["positions"].reshape(-1, 3)
    axis = "xyz".index(normal)
    assert np.ptp(pos[:, axis]) < 1e-4


def test_clip_removes_half_the_domain(case_id):
    full = _decode(client.get(f"/api/results/{case_id}/surface"))[1]["positions"].reshape(-1, 3)
    half = _decode(client.get(f"/api/results/{case_id}/clip?normal=x&position=0.5"))[1][
        "positions"
    ].reshape(-1, 3)
    assert half[:, 0].max() - half[:, 0].min() < 0.6 * (full[:, 0].max() - full[:, 0].min())


def test_streamlines_follow_uniform_flow(case_id):
    h, b = _decode(client.get(f"/api/results/{case_id}/streamlines?seeds=4"))
    pos = b["positions"].reshape(-1, 3)
    assert h["kind"] == "lines" and len(b["indices"]) % 2 == 0
    assert np.ptp(pos[:, 0]) > 1.0  # avanzano in x
    # y e z restano costanti per ogni linea: la dispersione totale e' quella dei seed
    assert np.ptp(pos[:, 1]) <= 0.8 * 3.5 + 1e-3


def test_isosurface_is_a_plane_at_constant_p(case_id):
    h, b = _decode(client.get(f"/api/results/{case_id}/isosurface?field=p&value=2.5"))
    pos = b["positions"].reshape(-1, 3)
    assert np.ptp(pos[:, 0]) < 0.6  # p cresce solo con x: iso-p = piano ~ x costante


def test_isosurface_out_of_range_is_422(case_id):
    assert client.get(f"/api/results/{case_id}/isosurface?field=p&value=9999").status_code == 422


def test_errors_are_clear(case_id):
    assert client.get(f"/api/results/{case_id}/slice?normal=q").status_code == 422
    assert client.get(f"/api/results/{case_id}/surface?time=99").status_code == 404
    empty = client.post("/api/cases/", json={"name": "e"}).json()["id"]
    assert client.get(f"/api/results/{empty}/surface").status_code == 404
    assert client.get("/api/results/../x/times").status_code in (400, 404)


def test_encode_decode_roundtrip():
    poly = pv.Sphere()
    poly.point_data["s"] = np.arange(poly.n_points, dtype=float)
    h, b = rs.decode(rs.encode(poly))
    assert h["n_points"] == poly.n_points
    np.testing.assert_allclose(b["positions"].reshape(-1, 3), poly.points, atol=1e-6)


def test_loaded_mesh_keeps_only_point_data_and_single_cache_entry(case_id):
    """I filtri leggono solo point_data: tenere anche gli array di cella
    raddoppiava la memoria, e una cache da 3 mesh piene poteva far uccidere
    dall'OOM la API (che non aveva un mem_limit)."""
    mesh, entry = rs.load_mesh(settings.cases_root / case_id, None)

    assert entry["time"] == 100
    assert mesh.point_data.keys() and not mesh.cell_data.keys()
    # cache LRU esplicita (E3): piu' voci entro tetto di memoria, liberabile
    info = rs.cache_info()
    assert 1 <= info["size"] <= info["maxsize"] and info["maxsize"] >= 2
    assert info["bytes"] > 0 and info["budget_bytes"] >= info["bytes"]
    rs.clear_cache()
    assert rs.cache_info()["size"] == 0


def test_legacy_layout_ignores_patch_directories():
    cid = client.post("/api/cases/", json={"name": "legacy"}).json()["id"]
    vtk = settings.cases_root / cid / "VTK"
    (vtk / "walls").mkdir(parents=True)
    for t in (5, 50):
        _field_mesh().save(str(vtk / f"caso_{t}.vtu"))
        (vtk / "walls" / f"walls_{t}.vtu").write_text("x")  # patch: da ignorare
    times = client.get(f"/api/results/{cid}/times").json()["times"]
    assert [x["file"] for x in times] == ["VTK/caso_5.vtu", "VTK/caso_50.vtu"]


def test_derived_fields_add_p_total_and_vorticity(case_id):
    h, _ = _decode(client.get(f"/api/results/{case_id}/surface"))
    f = client.get(f"/api/results/{case_id}/fields").json()
    names = {x["name"] for x in f["fields"]}
    assert {"p_total", "vorticity"} <= names
    # U = 2 m/s lungo x, rho = 1.225: p_total = p + 0.5*rho*U^2
    assert "p_total" in h["fields"]
    assert h["fields"]["vorticity"]["max"] == pytest.approx(0.0, abs=1e-5)
