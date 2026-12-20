"""Miniature dei risultati (ROADMAP 5.2). Il rendering richiede un display:
sotto xvfb-run (CI e worker) gira, altrimenti viene saltato."""

import os
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np
import pytest

pv = pytest.importorskip("pyvista")

from thumbnails import _time_of, find_internal_meshes, render_thumbnails


def test_time_extraction_from_openfoam_paths():
    assert _time_of(Path("VTK/case_100/internal.vtu")) == 100.0
    assert _time_of(Path("VTK/case_0.5.vtm")) == 0.5
    assert _time_of(Path("VTK/20/internal.vtu")) == 20.0
    assert _time_of(Path("VTK/nulla.vtu")) == 0.0


def test_finds_latest_internal_mesh_in_numeric_order(tmp_path):
    for t in ("case_20", "case_100", "case_3"):
        d = tmp_path / "VTK" / t
        (d / "boundary").mkdir(parents=True)
        (d / "internal.vtu").write_text("x")
        (d / "boundary" / "walls.vtu").write_text("x")  # da ignorare

    found = find_internal_meshes(tmp_path)
    assert [p.parent.name for p in found] == ["case_3", "case_20", "case_100"]


def test_no_vtk_raises_clear_error(tmp_path):
    with pytest.raises(FileNotFoundError):
        render_thumbnails(tmp_path)


needs_display = pytest.mark.skipif(
    not os.environ.get("DISPLAY") and shutil.which("xvfb-run") is None,
    reason="serve un display (xvfb-run)",
)


@needs_display
def test_renders_png_for_p_and_u(tmp_path):
    grid = pv.ImageData(dimensions=(6, 6, 6)).cast_to_unstructured_grid()
    grid.point_data["p"] = np.linspace(0, 1, grid.n_points)
    grid.point_data["U"] = np.random.default_rng(0).random((grid.n_points, 3))
    d = tmp_path / "VTK" / "case_10"
    d.mkdir(parents=True)
    grid.save(str(d / "internal.vtu"))

    if not os.environ.get("DISPLAY"):
        pv.start_xvfb()
    written = render_thumbnails(tmp_path)

    assert set(written) == {"thumb_p.png", "thumb_U.png"}
    assert (tmp_path / "postProcessing/thumb_p.png").read_bytes()[:4] == b"\x89PNG"
