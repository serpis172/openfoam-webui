"""Dominio cfMesh esterno: box del dominio + oggetto in cavita'.

`cartesianMesh` mescola il volume delimitato dalla superficie, quindi con il
solo STL di un'auto produce la mesh *dentro* la carrozzeria. Questi test
fissano il comportamento che rende cfMesh usabile per aerodinamica esterna:
un unico STL con il box del dominio (solid `inlet`/`outlet`) e l'oggetto
(solid `walls`), piu' changeDictionary per i tipi di patch.

La geometria reale (celle, patch) e' verificata con OpenFOAM v2406 a mano e
nei test di integrazione; qui non serve un'installazione OpenFOAM.
"""

import os
import struct
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from pathlib import Path

import pytest
from app.cfmesh_domain import build_external_domain, read_stl
from app.foam_templates.dicts import generate_case_files
from app.models import BoundaryCondition, CaseConfig, MeshSettings

CUBE = (-0.5, -0.5, -0.5, 0.5, 0.5, 0.5)
DOMAIN_MIN = [-2.0, -1.5, -1.5]
DOMAIN_MAX = [4.0, 1.5, 1.5]


def _cube_triangles(lo, hi):
    x0, y0, z0 = lo
    x1, y1, z1 = hi
    vertices = [
        (x0, y0, z0),
        (x1, y0, z0),
        (x1, y1, z0),
        (x0, y1, z0),
        (x0, y0, z1),
        (x1, y0, z1),
        (x1, y1, z1),
        (x0, y1, z1),
    ]
    quads = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    triangles = []
    for a, b, c, d in quads:
        triangles.append((vertices[a], vertices[b], vertices[c]))
        triangles.append((vertices[a], vertices[c], vertices[d]))
    return triangles


def _write_ascii_stl(path: Path, triangles, solid: str = "car") -> Path:
    lines = [f"solid {solid}"]
    for triangle in triangles:
        lines.append("  facet normal 0 0 0")
        lines.append("    outer loop")
        for point in triangle:
            lines.append(f"      vertex {point[0]} {point[1]} {point[2]}")
        lines.append("    endloop")
        lines.append("  endfacet")
    lines.append(f"endsolid {solid}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n")
    return path


def _write_binary_stl(path: Path, triangles) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as handle:
        handle.write(b"\0" * 80)
        handle.write(struct.pack("<I", len(triangles)))
        for a, b, c in triangles:
            handle.write(struct.pack("<3f", 0.0, 0.0, 0.0))
            for point in (a, b, c):
                handle.write(struct.pack("<3f", *point))
            handle.write(struct.pack("<H", 0))
    return path


def _cfmesh_config(domain: str) -> CaseConfig:
    # Dominio interno: la superficie racchiude il volume da mescolare e la
    # patch prende il nome del file STL. Dominio esterno: le patch sono
    # inlet/outlet/walls, gia' coperte dalle boundary condition di default.
    boundaries = None
    if domain == "internal":
        boundaries = [
            BoundaryCondition(name="inlet"),
            BoundaryCondition(name="outlet", U_type="zeroGradient", p_type="fixedValue"),
            BoundaryCondition(name="walls", patch_type="wall", U_type="noSlip"),
            BoundaryCondition(name="car", patch_type="wall", U_type="noSlip"),
        ]

    options = {"boundaries": boundaries} if boundaries else {}

    return CaseConfig(
        mesh=MeshSettings(
            mesh_type="cfMesh",
            cfmesh_domain=domain,
            stl_file="car.stl",
            domain_min=DOMAIN_MIN,
            domain_max=DOMAIN_MAX,
        ),
        **options,
    )


def _case_with_geometry() -> Path:
    case_dir = Path(tempfile.mkdtemp())
    _write_ascii_stl(
        case_dir / "constant/triSurface/car.stl",
        _cube_triangles(CUBE[:3], CUBE[3:]),
    )
    return case_dir


def test_external_domain_contains_domain_box_and_object_as_walls():
    case_dir = _case_with_geometry()
    triangle_count = len(read_stl(case_dir / "constant/triSurface/car.stl"))

    target = build_external_domain(case_dir, "car.stl", DOMAIN_MIN, DOMAIN_MAX)

    text = target.read_text()
    solids = [line.split(maxsplit=1)[1] for line in text.splitlines() if line.startswith("solid ")]

    # Il box diventa due patch (inlet sulla faccia a monte, outlet sulle
    # altre cinque), l'oggetto e' `walls`: sono le patch che le boundary
    # condition di default nominano gia'.
    assert solids == ["inlet", "outlet", "walls"]
    # 6 facce del box (2 triangoli ciascuna) + la geometria dell'oggetto.
    assert text.count("facet normal") == 12 + triangle_count


def test_external_domain_reads_binary_stl():
    case_dir = Path(tempfile.mkdtemp())
    _write_binary_stl(case_dir / "constant/triSurface/car.stl", _cube_triangles(CUBE[:3], CUBE[3:]))

    target = build_external_domain(case_dir, "car.stl", DOMAIN_MIN, DOMAIN_MAX)

    assert target.is_file()
    assert target.read_text().count("facet normal") == 12 + 12


def test_missing_geometry_raises_instead_of_writing_a_broken_domain():
    case_dir = Path(tempfile.mkdtemp())

    with pytest.raises(FileNotFoundError):
        build_external_domain(case_dir, "car.stl", DOMAIN_MIN, DOMAIN_MAX)


def test_cfmesh_external_meshdict_points_at_the_domain_surface():
    case_dir = _case_with_geometry()
    generate_case_files(case_dir, _cfmesh_config("external"), {"solver": "simpleFoam"})

    mesh_dict = (case_dir / "system/meshDict").read_text()

    assert 'surfaceFile "constant/triSurface/car_domain.stl";' in mesh_dict
    assert (case_dir / "constant/triSurface/car_domain.stl").is_file()
    assert "surfaceFeatureExtraction" in mesh_dict
    # cfMesh marca tutte le patch come wall: i tipi si correggono dopo.
    change_dict = (case_dir / "system/changeDictionaryDict").read_text()
    assert "inlet" in change_dict and "type            patch;" in change_dict


def test_cfmesh_internal_still_meshes_the_object_volume():
    case_dir = _case_with_geometry()
    generate_case_files(case_dir, _cfmesh_config("internal"), {"solver": "simpleFoam"})

    mesh_dict = (case_dir / "system/meshDict").read_text()

    assert 'surfaceFile "constant/triSurface/car.stl";' in mesh_dict
    assert not (case_dir / "constant/triSurface/car_domain.stl").exists()
    assert not (case_dir / "system/changeDictionaryDict").exists()


def test_external_cfmesh_patches_are_the_default_boundaries():
    # `walls` e' il patch dell'oggetto, non esiste nessun patch "car": la
    # config di default deve validare senza aggiunte.
    config = _cfmesh_config("external")
    assert config._available_patches() == ["inlet", "outlet", "walls"]

    internal = _cfmesh_config("internal")
    assert "car" in internal._available_patches()


def test_external_cfmesh_rejects_a_boundary_for_the_stl_patch():
    with pytest.raises(ValueError, match="Available patches: inlet, outlet, walls"):
        CaseConfig(
            mesh=MeshSettings(
                mesh_type="cfMesh",
                cfmesh_domain="external",
                stl_file="car.stl",
                domain_min=DOMAIN_MIN,
                domain_max=DOMAIN_MAX,
            ),
            boundaries=[
                BoundaryCondition(name="inlet"),
                BoundaryCondition(name="outlet", U_type="zeroGradient", p_type="fixedValue"),
                BoundaryCondition(name="walls", patch_type="wall", U_type="noSlip"),
                BoundaryCondition(name="car", patch_type="wall", U_type="noSlip"),
            ],
        )


def test_cfmesh_domain_value_is_validated():
    with pytest.raises(ValueError, match="cfmesh_domain non supportato"):
        MeshSettings(mesh_type="cfMesh", cfmesh_domain="outside")
