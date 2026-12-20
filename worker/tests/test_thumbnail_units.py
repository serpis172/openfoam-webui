"""render_thumbnails senza display: il plotter viene sostituito.

Il test con il rendering vero resta in test_thumbnails.py e richiede
xvfb-run. Qui si copre la logica: scelta del piano, |U|, campi mancanti,
mesh vuota e chiusura del plotter anche in caso di errore.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from types import SimpleNamespace

import numpy as np
import pytest
import thumbnails


class FakeMesh:
    def __init__(self, n_cells=10, bounds=(0, 2, 0, 1, 0, 1), fields=("p", "U")):
        self.n_cells = n_cells
        self.bounds = bounds
        self.center = (1.0, 0.5, 0.5)
        self.point_data = {
            "p": np.array([1.0, 2.0, 3.0]),
            "U": np.array([[1.0, 0.0, 0.0], [0.0, 2.0, 0.0], [0.0, 0.0, 3.0]]),
        }
        self.cell_data = {}
        for name in list(self.point_data):
            if name not in fields:
                self.point_data.pop(name)
        self.sliced_with = None

    def slice(self, normal, origin):
        self.sliced_with = normal
        return self

    def extract_surface(self):
        return self

    def __setitem__(self, key, value):
        self.point_data[key] = value


class FakePlotter:
    instances = []

    def __init__(self, off_screen=True, window_size=None):
        self.closed = False
        self.screenshots = []
        self.mesh_scalars = []
        FakePlotter.instances.append(self)

    def set_background(self, color):
        pass

    def add_mesh(self, mesh, scalars=None, **kwargs):
        self.mesh_scalars.append(scalars)

    def reset_camera(self):
        pass

    def screenshot(self, path):
        self.screenshots.append(path)

    def close(self):
        self.closed = True


def _vtk_file(tmp_path):
    d = tmp_path / "VTK" / "case_1"
    d.mkdir(parents=True)
    target = d / "internal.vtu"
    target.write_text("x")
    return target


def test_renders_p_and_magnitude_of_u(tmp_path, monkeypatch):
    _vtk_file(tmp_path)
    mesh = FakeMesh()
    FakePlotter.instances = []
    monkeypatch.setattr(
        thumbnails,
        "pv",
        SimpleNamespace(
            read=lambda path: mesh,
            Plotter=FakePlotter,
            MultiBlock=type("MB", (), {}),
        ),
    )

    written = thumbnails.render_thumbnails(tmp_path)

    assert written == ["thumb_p.png", "thumb_U.png"]
    assert np.allclose(mesh.point_data["|U|"], [1.0, 2.0, 3.0])
    # un plotter per campo: i scalari vanno raccolti da tutte le istanze
    assert [s for p in FakePlotter.instances for s in p.mesh_scalars] == ["p", "|U|"]
    assert all(p.closed for p in FakePlotter.instances)


def test_thin_domain_uses_z_plane(tmp_path, monkeypatch):
    _vtk_file(tmp_path)
    mesh = FakeMesh(bounds=(0, 2, 0, 0, 0, 1))
    monkeypatch.setattr(
        thumbnails,
        "pv",
        SimpleNamespace(
            read=lambda path: mesh,
            Plotter=FakePlotter,
            MultiBlock=type("MB", (), {}),
        ),
    )

    thumbnails.render_thumbnails(tmp_path)

    assert mesh.sliced_with == "z"


def test_plotter_is_closed_even_if_screenshot_fails(tmp_path, monkeypatch):
    _vtk_file(tmp_path)

    class Broken(FakePlotter):
        def screenshot(self, path):
            raise RuntimeError("display perso")

    monkeypatch.setattr(
        thumbnails,
        "pv",
        SimpleNamespace(
            read=lambda path: FakeMesh(),
            Plotter=Broken,
            MultiBlock=type("MB", (), {}),
        ),
    )

    with pytest.raises(RuntimeError, match="display perso"):
        thumbnails.render_thumbnails(tmp_path)
    assert all(p.closed for p in Broken.instances)


def test_missing_field_is_an_error(tmp_path, monkeypatch):
    _vtk_file(tmp_path)
    monkeypatch.setattr(
        thumbnails,
        "pv",
        SimpleNamespace(
            read=lambda path: FakeMesh(fields=("p", "U")),
            Plotter=FakePlotter,
            MultiBlock=type("MB", (), {}),
        ),
    )

    with pytest.raises(ValueError, match="nessuno dei campi"):
        thumbnails.render_thumbnails(tmp_path, fields=("k",))


def test_empty_mesh_is_an_error(tmp_path, monkeypatch):
    _vtk_file(tmp_path)
    monkeypatch.setattr(
        thumbnails,
        "pv",
        SimpleNamespace(
            read=lambda path: FakeMesh(n_cells=0),
            Plotter=FakePlotter,
            MultiBlock=type("MB", (), {}),
        ),
    )

    with pytest.raises(ValueError, match="mesh vuota"):
        thumbnails.render_thumbnails(tmp_path)


def test_multiblock_is_combined(tmp_path, monkeypatch):
    _vtk_file(tmp_path)

    class Multi(dict):
        n_cells = 3

        def combine(self):
            return FakeMesh(n_cells=10)

    monkeypatch.setattr(
        thumbnails,
        "pv",
        SimpleNamespace(
            read=lambda path: Multi(),
            Plotter=FakePlotter,
            MultiBlock=Multi,
        ),
    )

    assert thumbnails.render_thumbnails(tmp_path) == ["thumb_p.png", "thumb_U.png"]
