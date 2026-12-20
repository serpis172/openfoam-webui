"""Controllo mesh degenere + export GLB (ROADMAP 1.3)."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np
import pytest

pv = pytest.importorskip("pyvista")
trimesh = pytest.importorskip("trimesh")

from mesh_export import DegenerateMeshError, export_mesh_preview, inspect_mesh

CUBE = np.array(
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
    dtype=float,
)


def _hex_grid(points):
    cells = np.hstack([[8], np.arange(8)])
    return pv.UnstructuredGrid(cells, np.array([pv.CellType.HEXAHEDRON]), points)


def test_valid_mesh_passes():
    report = inspect_mesh(_hex_grid(CUBE))
    assert report["mesh_valid"] is True
    assert report["n_cells"] == 1
    assert report["n_negative_volume_cells"] == 0


def test_empty_mesh_is_invalid_with_actionable_message():
    report = inspect_mesh(pv.UnstructuredGrid())
    assert report["mesh_valid"] is False
    assert "0 celle" in report["issues"][0]
    assert "location_in_mesh" in report["issues"][0]


def test_inverted_cell_is_detected():
    inverted = _hex_grid(CUBE[[4, 5, 6, 7, 0, 1, 2, 3]])
    report = inspect_mesh(inverted)
    assert report["n_negative_volume_cells"] == 1
    assert report["mesh_valid"] is False  # 1/1 celle > soglia 0.1%


def test_few_inverted_cells_are_only_a_warning():
    # 2000 celle sane + 1 invertita = 0.05% < soglia
    good = [_hex_grid(CUBE + [i * 2, 0, 0]) for i in range(2000)]
    bad = _hex_grid(CUBE[[4, 5, 6, 7, 0, 1, 2, 3]] + [-5, 0, 0])
    merged = good[0].merge(good[1:] + [bad], merge_points=False)
    report = inspect_mesh(merged)
    assert report["n_negative_volume_cells"] == 1
    assert report["mesh_valid"] is True
    assert report["warnings"]


def test_export_raises_degenerate_error_not_pyvista_exception(tmp_path):
    empty = tmp_path / "empty.vtu"
    pv.UnstructuredGrid().save(str(empty))
    with pytest.raises(DegenerateMeshError) as exc:
        export_mesh_preview(empty, tmp_path / "out.glb")
    assert exc.value.issues


def test_export_writes_loadable_glb_without_a_display(tmp_path):
    source = tmp_path / "mesh.vtu"
    _hex_grid(CUBE).save(str(source))
    out = tmp_path / "preview.glb"

    stats = export_mesh_preview(source, out)

    assert out.read_bytes()[:4] == b"glTF"
    assert stats["original_cells"] == 1
    assert stats["exported_triangles"] == 12  # 6 facce x 2 triangoli
    assert stats["decimated"] is False
    scene = trimesh.load(str(out))
    assert sum(len(g.faces) for g in scene.geometry.values()) == 12


def test_export_decimates_heavy_surfaces(tmp_path):
    sphere = pv.Sphere(theta_resolution=120, phi_resolution=120)
    ugrid = sphere.cast_to_unstructured_grid()
    # una sfera di sola superficie ha celle 2D: compute_cell_sizes non da' volume,
    # ma l'export deve comunque funzionare e decimare
    source = tmp_path / "sphere.vtu"
    ugrid.save(str(source))
    stats = export_mesh_preview(source, tmp_path / "s.glb", max_triangles=2000)
    assert stats["decimated"] is True
    assert stats["exported_triangles"] <= 2500
