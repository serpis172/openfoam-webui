"""Router geometry: analisi STL, path traversal e 409 durante un job."""

import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import fakeredis
import numpy as np
import pytest
from app.config import settings
from app.main import app
from app.routers import jobs
from fastapi.testclient import TestClient

client = TestClient(app)


@pytest.fixture
def fake_redis(monkeypatch):
    redis = fakeredis.FakeRedis()
    monkeypatch.setattr(jobs, "redis_client", lambda: redis)
    return redis


def cube_stl(half: float = 0.5) -> bytes:
    """Cubo chiuso in ASCII STL (il caso reale: la geometria dell'utente)."""
    h = half
    faces = [
        [(h, -h, -h), (h, h, -h), (h, h, h), (h, -h, h)],
        [(-h, -h, -h), (-h, -h, h), (-h, h, h), (-h, h, -h)],
        [(-h, h, -h), (-h, h, h), (h, h, h), (h, h, -h)],
        [(-h, -h, -h), (h, -h, -h), (h, -h, h), (-h, -h, h)],
        [(-h, -h, h), (h, -h, h), (h, h, h), (-h, h, h)],
        [(-h, -h, -h), (-h, h, -h), (h, h, -h), (h, -h, -h)],
    ]
    lines = ["solid cube"]
    for quad in faces:
        for tri in ((quad[0], quad[1], quad[2]), (quad[0], quad[2], quad[3])):
            a, b, c = (np.array(v, dtype=float) for v in tri)
            n = np.cross(b - a, c - a)
            n = n / np.linalg.norm(n)
            lines.append(f"  facet normal {n[0]:.6f} {n[1]:.6f} {n[2]:.6f}")
            lines.append("    outer loop")
            for v in tri:
                lines.append(f"      vertex {v[0]:.6f} {v[1]:.6f} {v[2]:.6f}")
            lines.append("    endloop")
            lines.append("  endfacet")
    lines.append("endsolid cube")
    return ("\n".join(lines) + "\n").encode()


def create_case_with_stl(name="caso geometria"):
    case_id = client.post("/api/cases/", json={"name": name, "solver": "simpleFoam"}).json()["id"]
    response = client.post(
        f"/api/files/{case_id}/upload/constant/triSurface/box.stl",
        files={"file": ("box.stl", cube_stl())},
    )
    assert response.status_code == 200
    return case_id


def test_analyze_returns_metrics_flow_and_safe_suggestions():
    case_id = create_case_with_stl()

    response = client.post(
        f"/api/geometry/{case_id}/analyze",
        json={"stl_file": "box.stl", "velocity": 20.0},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["repair"]["applied"] is False
    assert data["metrics"]["watertight"] is True
    assert data["flow"]["reynolds"] > 0
    assert data["flow"]["turbulence_model"] == "kOmegaSST"
    # location_in_mesh deve stare dentro il dominio suggerito, non a (0,0,0)
    loc = data["suggested"]["location_in_mesh"]
    assert len(loc) == 3
    lo, hi = data["suggested"]["domain_min"], data["suggested"]["domain_max"]
    assert all(a <= b <= c for a, b, c in zip(lo, loc, hi))


def test_missing_stl_is_404():
    case_id = client.post("/api/cases/", json={"name": "senza stl", "solver": "simpleFoam"}).json()[
        "id"
    ]

    response = client.post(f"/api/geometry/{case_id}/analyze", json={"stl_file": "nope.stl"})

    assert response.status_code == 404


def test_stl_file_name_cannot_escape_tri_surface():
    case_id = create_case_with_stl()

    response = client.post(
        f"/api/geometry/{case_id}/analyze", json={"stl_file": "../../etc/passwd"}
    )

    # il nome viene ridotto al basename: nessuna lettura fuori dal caso
    assert response.status_code == 404


def test_invalid_flow_input_is_422():
    case_id = create_case_with_stl()

    response = client.post(
        f"/api/geometry/{case_id}/analyze",
        json={"stl_file": "box.stl", "velocity": -1},
    )

    assert response.status_code == 422


def test_repair_is_409_while_a_job_runs(fake_redis):
    case_id = create_case_with_stl()
    fake_redis.set(f"lock:case:{case_id}", "token-del-worker")

    assert (
        client.post(
            f"/api/geometry/{case_id}/analyze",
            json={"stl_file": "box.stl", "repair": True},
        ).status_code
        == 409
    )

    # la sola analisi resta permessa: e' in lettura
    assert (
        client.post(f"/api/geometry/{case_id}/analyze", json={"stl_file": "box.stl"}).status_code
        == 200
    )


def test_unknown_case_is_404():
    assert (
        client.post(
            "/api/geometry/nonesistente123/analyze", json={"stl_file": "box.stl"}
        ).status_code
        == 404
    )


def test_stl_path_is_inside_tri_surface():
    """L'STL analizzato e' sempre constant/triSurface/<basename>."""
    case_id = create_case_with_stl()
    assert (settings.cases_root / case_id / "constant/triSurface/box.stl").is_file()


def test_scale_updates_stl_and_keeps_original():
    case_id = create_case_with_stl()
    path = settings.cases_root / case_id / "constant/triSurface/box.stl"
    original = path.read_bytes()

    response = client.post(
        f"/api/geometry/{case_id}/scale",
        json={"stl_file": "box.stl", "factor": 0.5},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["scale_factor"] == 0.5
    assert data["backup"] == ".original/box.stl"
    assert data["characteristic_length"] == pytest.approx(0.5, abs=1e-6)
    assert data["size"] == pytest.approx([0.5, 0.5, 0.5], abs=1e-6)
    assert path.read_bytes() != original
    backup = path.parent / ".original" / "box.stl"
    assert backup.read_bytes() == original


def test_scale_rejects_invalid_factor_and_missing_file():
    case_id = create_case_with_stl()

    for bad in (0, -1):
        response = client.post(
            f"/api/geometry/{case_id}/scale",
            json={"stl_file": "box.stl", "factor": bad},
        )
        assert response.status_code == 422

    missing = client.post(
        f"/api/geometry/{case_id}/scale",
        json={"stl_file": "nope.stl", "factor": 0.001},
    )
    assert missing.status_code == 404


def test_transform_rotates_translates_and_keeps_original():
    case_id = create_case_with_stl()
    path = settings.cases_root / case_id / "constant/triSurface/box.stl"
    original = path.read_bytes()

    rotated = client.post(
        f"/api/geometry/{case_id}/transform",
        json={"stl_file": "box.stl", "rotate": [0, 0, 45]},
    )
    assert rotated.status_code == 200, rotated.text
    # un cubo ruotato di 45 gradi attorno a z ha estensione sqrt(2) in x e y
    assert rotated.json()["size"][0] == pytest.approx(2**0.5, abs=1e-4)
    assert rotated.json()["size"][1] == pytest.approx(2**0.5, abs=1e-4)
    assert rotated.json()["size"][2] == pytest.approx(1.0, abs=1e-4)

    moved = client.post(
        f"/api/geometry/{case_id}/transform",
        json={"stl_file": "box.stl", "translate": [1, 2, 3]},
    )
    assert moved.status_code == 200, moved.text
    data = moved.json()
    assert data["translation"] == [1, 2, 3]
    assert data["backup"] == ".original/box.stl"
    check = client.post(f"/api/geometry/{case_id}/analyze", json={"stl_file": "box.stl"}).json()
    box = check["metrics"]["bounding_box"]
    center = [(box["min"][i] + box["max"][i]) / 2 for i in range(3)]
    assert center == pytest.approx([1, 2, 3], abs=1e-4)
    # il backup resta l'originale non trasformato
    assert (path.parent / ".original/box.stl").read_bytes() == original


def test_transform_rejects_bad_vectors_and_missing_file():
    case_id = create_case_with_stl()

    bad = client.post(
        f"/api/geometry/{case_id}/transform",
        json={"stl_file": "box.stl", "translate": [1, 2]},
    )
    assert bad.status_code == 422

    missing = client.post(
        f"/api/geometry/{case_id}/transform",
        json={"stl_file": "nope.stl", "translate": [1, 0, 0]},
    )
    assert missing.status_code == 404
