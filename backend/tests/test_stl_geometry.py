"""Analisi e riparazione STL (ROADMAP 3.1).

I numeri sono verificabili a mano su un cubo unitario: area 6, volume 1,
area frontale 1, lunghezza caratteristica 1. Il test piu' importante non e'
quello del caso pulito ma quello del caso rotto: un triangolo invertito deve
comparire come spigolo incoerente, e la riparazione deve riportare il volume
a 1 con zero spigoli incoerenti.
"""

import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.stl_geometry import analyse, analyse_stl, repair, write_ascii_stl
from app.cfmesh_domain import read_stl

client = TestClient(app)

Point = tuple[float, float, float]

# Cubo unitario [0,1]^3 con le 12 facce orientate verso l'esterno.
CUBE: list[tuple[Point, Point, Point]] = [
    ((0, 0, 0), (0, 1, 0), (1, 1, 0)),
    ((0, 0, 0), (1, 1, 0), (1, 0, 0)),  # z = 0
    ((0, 0, 1), (1, 0, 1), (1, 1, 1)),
    ((0, 0, 1), (1, 1, 1), (0, 1, 1)),  # z = 1
    ((0, 0, 0), (1, 0, 0), (1, 0, 1)),
    ((0, 0, 0), (1, 0, 1), (0, 0, 1)),  # y = 0
    ((0, 1, 0), (0, 1, 1), (1, 1, 1)),
    ((0, 1, 0), (1, 1, 1), (1, 1, 0)),  # y = 1
    ((0, 0, 0), (0, 0, 1), (0, 1, 1)),
    ((0, 0, 0), (0, 1, 1), (0, 1, 0)),  # x = 0
    ((1, 0, 0), (1, 1, 0), (1, 1, 1)),
    ((1, 0, 0), (1, 1, 1), (1, 0, 1)),  # x = 1
]


def test_closed_cube_metrics():
    result = analyse(CUBE)

    assert result["triangles"] == 12
    assert result["vertices"] == 8
    assert result["surface_area"] == pytest.approx(6.0)
    assert result["volume"] == pytest.approx(1.0)
    assert result["frontal_area"] == pytest.approx(1.0)
    assert result["characteristic_length"] == pytest.approx(1.0)
    assert result["closed"] is True
    assert result["boundary_edges"] == 0
    assert result["non_manifold_edges"] == 0
    assert result["inconsistent_edges"] == 0
    assert result["orientation_outward"] is True
    assert result["advice"] == []


def test_cube_with_a_hole_reports_open_edges():
    result = analyse(CUBE[1:])  # tolgo un triangolo della faccia z = 0

    assert result["closed"] is False
    assert result["boundary_edges"] == 3
    assert any("non e' chiusa" in line for line in result["advice"])


def test_duplicate_triangle_is_counted():
    result = analyse([*CUBE, CUBE[0]])

    assert result["duplicate_triangles"] == 1
    # La faccia duplicata rende i suoi tre spigoli non-manifold.
    assert result["non_manifold_edges"] == 3


def test_flipped_triangle_is_detected_and_repaired():
    broken = list(CUBE)
    a, b, c = broken[0]
    broken[0] = (a, c, b)

    analysis = analyse(broken)
    assert analysis["inconsistent_edges"] == 3

    repaired, summary = repair(broken)
    after = analyse(repaired)

    assert after["volume"] == pytest.approx(1.0)
    assert after["closed"] is True
    assert after["inconsistent_edges"] == 0
    assert summary["flipped_triangles"] >= 1


def test_repair_welds_duplicated_vertices_and_drops_degenerates():
    # STL "sporco": ogni triangolo con i propri vertici (gia' cosi' e'), un
    # triangolo degenere e un duplicato.
    degenerate = ((0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (2.0, 0.0, 0.0))
    dirty = [*CUBE, degenerate, CUBE[3]]

    repaired, summary = repair(dirty)
    result = analyse(repaired)

    assert summary["degenerate_removed"] == 1
    assert summary["duplicate_removed"] == 1
    assert result["triangles"] == 12
    assert result["closed"] is True


def _translated(triangles, dx: float) -> list[tuple[Point, Point, Point]]:
    return [
        tuple((x + dx, y, z) for (x, y, z) in triangle)  # type: ignore[misc]
        for triangle in triangles
    ]


def test_repair_orients_each_disconnected_component():
    # Due cubi disgiunti: il primo gia' corretto, il secondo con le normali
    # invertite. Il volume totale e' nullo, quindi un ribaltamento globale
    # non li sistema: serve un orientamento per componente.
    outward = _translated(CUBE, 0.0)
    inverted = [(a, c, b) for (a, b, c) in _translated(CUBE, 3.0)]
    broken = [*outward, *inverted]

    analysis = analyse(broken)
    assert analysis["closed"] is True
    assert analysis["inconsistent_edges"] == 0
    assert analysis["volume"] == pytest.approx(0.0, abs=1e-9)

    repaired, summary = repair(broken)
    after = analyse(repaired)

    assert summary["components"] == 2
    assert summary["inverted_components"] == 1
    assert after["volume"] == pytest.approx(2.0)
    assert after["closed"] is True
    assert after["inconsistent_edges"] == 0
    # Ogni cubo punta fuori per conto suo, non solo la somma.
    assert analyse(repaired[:12])["orientation_outward"] is True
    assert analyse(repaired[12:])["orientation_outward"] is True


def test_inward_normals_are_flipped_by_repair():
    inward = [(a, c, b) for (a, b, c) in CUBE]

    assert analyse(inward)["orientation_outward"] is False

    repaired, summary = repair(inward)

    assert summary["flipped_triangles"] == len(inward)
    assert analyse(repaired)["orientation_outward"] is True


def test_topology_can_be_skipped_without_losing_metrics():
    result = analyse(CUBE, check_topology=False)

    assert result["topology_checked"] is False
    assert result["closed"] is None
    assert result["boundary_edges"] is None
    assert result["volume"] == pytest.approx(1.0)


def test_analysis_round_trip_through_disk(tmp_path):
    path = write_ascii_stl(tmp_path / "cube.stl", CUBE)
    triangles = read_stl(path)

    result = analyse_stl(path)

    assert len(triangles) == 12
    assert result["stl_file"] == "cube.stl"
    assert result["volume"] == pytest.approx(1.0)
    assert result["closed"] is True


def test_empty_geometry_is_rejected():
    with pytest.raises(ValueError):
        analyse([])


def _upload_case(name: str) -> str:
    return client.post("/api/cases/", json={"name": name, "solver": "simpleFoam"}).json()["id"]


def test_api_analysis_endpoint(tmp_path):
    case_id = _upload_case("Analisi geometria")
    path = settings.cases_root / case_id / "constant/triSurface/ala.stl"
    write_ascii_stl(path, CUBE)

    response = client.get(f"/api/cases/{case_id}/geometry?stl_file=ala.stl")

    assert response.status_code == 200
    body = response.json()
    assert body["closed"] is True
    assert body["frontal_area"] == pytest.approx(1.0)
    assert body["characteristic_length"] == pytest.approx(1.0)


def test_api_analysis_reports_a_missing_stl():
    case_id = _upload_case("Senza STL")

    response = client.get(f"/api/cases/{case_id}/geometry")

    assert response.status_code == 404
    assert "STL" in response.json()["detail"]


def test_api_repair_writes_a_new_file_and_keeps_the_original():
    case_id = _upload_case("Riparazione")
    source = settings.cases_root / case_id / "constant/triSurface/corpo.stl"
    broken = list(CUBE)
    a, b, c = broken[0]
    broken[0] = (a, c, b)
    write_ascii_stl(source, broken)

    response = client.post(f"/api/cases/{case_id}/geometry/repair?stl_file=corpo.stl")

    assert response.status_code == 200
    body = response.json()
    assert body["repaired_file"].endswith("corpo_repaired.stl")
    assert body["summary"]["flipped_triangles"] >= 1

    repaired = settings.cases_root / case_id / "constant/triSurface/corpo_repaired.stl"
    assert repaired.is_file()
    assert source.is_file()

    after = analyse_stl(repaired)
    assert after["closed"] is True
    assert after["inconsistent_edges"] == 0
