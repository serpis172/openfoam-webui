"""Raffinamento locale di cfMesh e passaggio del minCellSize.

cfMesh accetta una sola fascia di raffinamento per superficie, mentre la UI
permette di definire piu' fasce per distanza (come snappyHexMesh). Il
generatore riduce la lista alla fascia piu' fine (cellSize) e alla distanza
piu' ampia (spessore in celle): questi test fissano quella riduzione, perche'
un `localRefinement` mal calcolato non fa fallire cartesianMesh, produce solo
una mesh diversa da quella che l'utente ha chiesto.
"""

import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())

from pathlib import Path

from app.models import CaseConfig, MeshSettings, RefinementDistance
from app.templates_generator import generate_case_files


def _write_box_stl(path: Path) -> Path:
    vertices = [
        (0, 0, 0), (1, 0, 0), (1, 1, 1), (0, 1, 1),
    ]
    lines = ["solid box"]
    for triangle in ((vertices[0], vertices[1], vertices[2]), (vertices[0], vertices[2], vertices[3])):
        lines += ["  facet normal 0 0 0", "    outer loop"]
        for point in triangle:
            lines.append(f"      vertex {point[0]} {point[1]} {point[2]}")
        lines += ["    endloop", "  endfacet"]
    lines.append("endsolid box")

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n")
    return path


def _mesh_dict(bands, surface_refinement=3, min_cell_size=None) -> str:
    case_dir = Path(tempfile.mkdtemp())
    _write_box_stl(case_dir / "constant/triSurface/car.stl")

    config = CaseConfig(
        mesh=MeshSettings(
            mesh_type="cfMesh",
            cfmesh_domain="external",
            stl_file="car.stl",
            domain_min=[-1, -1, -1],
            domain_max=[4, 1, 1],
            surface_refinement=surface_refinement,
            refinement_distances=bands,
            min_cell_size=min_cell_size,
            max_cell_size=0.1,
        ),
    )

    generate_case_files(case_dir, config, {"solver": "simpleFoam"})
    return (case_dir / "system/meshDict").read_text()


def test_no_local_refinement_without_distance_bands():
    mesh_dict = _mesh_dict([])

    # boundaryCellSize copre gia' la parete: nessuna fascia implicita, i casi
    # esistenti non cambiano comportamento.
    assert "localRefinement" not in mesh_dict
    assert "boundaryCellSize" in mesh_dict


def test_distance_bands_become_one_graded_local_refinement():
    mesh_dict = _mesh_dict(
        [
            RefinementDistance(distance=0.2, level=5),
            RefinementDistance(distance=1.0, level=2),
        ]
    )

    assert "localRefinement" in mesh_dict
    # Fascia piu' fine: 0.1 / 2^5 = 0.003125 m.
    assert "cellSize            0.003125;" in mesh_dict
    # Spessore: 1.0 m / 0.003125 m = 320 celle.
    assert "refinementThickness 320;" in mesh_dict
    assert '"car_domain.stl"' in mesh_dict


def test_min_cell_size_is_respected_and_caps_the_finest_band():
    mesh_dict = _mesh_dict(
        [RefinementDistance(distance=0.5, level=6)],
        min_cell_size=0.01,
    )

    # 0.1/2^6 = 0.0015625 < minCellSize: vince il minimo dell'utente.
    assert "cellSize            0.01;" in mesh_dict
    assert "minCellSize             0.01;" in mesh_dict


def test_boxes_are_kept_as_volume_refinements():
    case_dir = Path(tempfile.mkdtemp())
    _write_box_stl(case_dir / "constant/triSurface/car.stl")

    config = CaseConfig(
        mesh=MeshSettings(
            mesh_type="cfMesh",
            cfmesh_domain="external",
            stl_file="car.stl",
            domain_min=[-1, -1, -1],
            domain_max=[4, 1, 1],
            max_cell_size=0.2,
            refinement_boxes=[
                {"name": "wake", "min": [1, -0.5, -0.5], "max": [3, 0.5, 0.5], "level": 2}
            ],
        ),
    )

    generate_case_files(case_dir, config, {"solver": "simpleFoam"})
    mesh_dict = (case_dir / "system/meshDict").read_text()

    assert "objectRefinements" in mesh_dict
    assert "wake" in mesh_dict
    # Livello 2 su maxCellSize 0.2 -> cella 0.05.
    assert "cellSize 0.05;" in mesh_dict
