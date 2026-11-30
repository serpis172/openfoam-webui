"""Dominio calcolato dal bounding box della geometria.

Le regole sono quelle del calcolo esterno (a monte 1 lunghezza, a valle 3,
laterale 1) e i test le fissano in numeri: se qualcuno cambia un default, il
dominio proposto cambia e il test lo dice. Il rapporto di blocco e' l'altra
meta' del contratto: e' il numero che la UI mostra per avvisare che i
contorni stanno troppo vicini all'oggetto.
"""

import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.domain_auto import suggest_domain, suggest_domain_from_file
from app.main import app

client = TestClient(app)

# Oggetto: 1 m in x, 0.2 m in y, 0.2 m in z, centrato sull'origine in y/z.
LOW = [0.0, -0.1, -0.1]
HIGH = [1.0, 0.1, 0.1]


def _write_box_stl(path: Path, low, high) -> Path:
    """STL minimo con due triangoli ai vertici del box: basta per il bounds."""

    x0, y0, z0 = low
    x1, y1, z1 = high

    triangles = [
        ((x0, y0, z0), (x1, y0, z0), (x1, y1, z1)),
        ((x0, y0, z0), (x1, y1, z1), (x0, y1, z1)),
    ]

    lines = ["solid probe"]
    for triangle in triangles:
        lines.append("  facet normal 0 0 0")
        lines.append("    outer loop")
        for point in triangle:
            lines.append(f"      vertex {point[0]} {point[1]} {point[2]}")
        lines.append("    endloop")
        lines.append("  endfacet")
    lines.append("endsolid probe")

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n")
    return path


def test_domain_uses_reference_length_multipliers():
    suggestion = suggest_domain(LOW, HIGH, cell_size=0.1)

    # x: -1 a monte (1 L) e +3 a valle (3 L) dall'oggetto lungo 1 m.
    assert suggestion["domain_min"][0] == pytest.approx(-1.0)
    assert suggestion["domain_max"][0] == pytest.approx(4.0)

    # y/z: il margine laterale (1 L = 1 m) e' piu' grande della semi-altezza
    # dell'oggetto (0.1 m), quindi vince.
    assert suggestion["domain_min"][1] == pytest.approx(-1.0)
    assert suggestion["domain_max"][1] == pytest.approx(1.0)
    assert suggestion["domain_min"][2] == pytest.approx(-1.0)
    assert suggestion["domain_max"][2] == pytest.approx(1.0)

    assert suggestion["cells"] == [50, 20, 20]
    assert suggestion["reference_length"] == pytest.approx(1.0)


def test_domain_keeps_lateral_margin_at_least_the_object():
    # Oggetto alto 4 m in y, margine laterale 0.5 L = 1 m: il dominio deve
    # contenere l'oggetto, non affettarlo.
    low = [0.0, -2.0, -0.1]
    high = [4.0, 2.0, 0.1]

    suggestion = suggest_domain(low, high, lateral=0.5, vertical=0.5)

    assert suggestion["domain_min"][1] == pytest.approx(-2.0)
    assert suggestion["domain_max"][1] == pytest.approx(2.0)


def test_domain_blockage_ratio_is_reported():
    suggestion = suggest_domain(LOW, HIGH)

    # Area frontale oggetto (0.2 x 0.2) / area frontale dominio (2 x 2).
    assert suggestion["blockage_ratio"] == pytest.approx(0.01)


def test_flat_object_without_streamwise_extent_still_gets_a_domain():
    # Lastra normale al flusso: span x = 0. La lunghezza di riferimento
    # diventa la media delle altre due, cioe' la dimensione frontale (2 m).
    suggestion = suggest_domain([0.0, -1.0, -1.0], [0.0, 1.0, 1.0], upstream=1.0, downstream=2.0)

    assert suggestion["reference_length"] == pytest.approx(2.0)
    assert suggestion["domain_max"][0] == pytest.approx(4.0)


def test_degenerate_geometry_is_rejected():
    # Solo un oggetto senza estensione su NESSUN asse non ha dominio: una
    # piastra sottile (span 0 su un asse) e' gestita dal fallback sopra.
    with pytest.raises(ValueError, match="degenere"):
        suggest_domain([1, 1, 1], [1, 1, 1])


def test_negative_margins_are_rejected():
    with pytest.raises(ValueError, match="negativi"):
        suggest_domain(LOW, HIGH, downstream=-1)


def test_suggestion_from_file_reads_the_stl(tmp_path):
    path = _write_box_stl(tmp_path / "constant/triSurface/car.stl", LOW, HIGH)

    suggestion = suggest_domain_from_file(path, downstream=4.0)

    assert suggestion["stl_file"] == "car.stl"
    assert suggestion["bounds_max"][1] == pytest.approx(0.1)
    assert suggestion["domain_max"][0] == pytest.approx(5.0)


def test_api_returns_the_suggestion_for_an_uploaded_geometry():
    case_id = client.post(
        "/api/cases/", json={"name": "Dominio automatico", "solver": "simpleFoam"}
    ).json()["id"]

    _write_box_stl(
        settings.cases_root / case_id / "constant/triSurface/ala.stl",
        LOW,
        HIGH,
    )

    response = client.post(
        f"/api/cases/{case_id}/domain-suggestion",
        json={"stl_file": "ala.stl", "upstream": 2.0, "downstream": 5.0},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["case_id"] == case_id
    assert body["domain_min"][0] == pytest.approx(-2.0)
    assert body["domain_max"][0] == pytest.approx(6.0)


def test_api_reports_a_missing_geometry():
    case_id = client.post(
        "/api/cases/", json={"name": "Senza geometria", "solver": "simpleFoam"}
    ).json()["id"]

    response = client.post(f"/api/cases/{case_id}/domain-suggestion", json={})

    assert response.status_code == 404
    assert "STL" in response.json()["detail"]
