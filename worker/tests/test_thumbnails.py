"""Anteprima dei risultati (ROADMAP 5.2).

Il rendering vero richiede VTK + display e non e' verificabile qui: i test
coprono la parte deterministica, cioe' quale file VTK viene scelto e che
senza dati l'errore sia comprensibile invece di un'eccezione di pyvista.
"""

import os
import time
from pathlib import Path

import pytest

from thumbnails import latest_vtk, render_case_thumbnail


def _touch(path: Path, content: bytes = b"# vtk DataFile Version 3.0\n") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    return path


def test_latest_vtk_picks_the_most_recent_file(tmp_path):
    old = _touch(tmp_path / "VTK/case_100.vtk")
    new = _touch(tmp_path / "VTK/case_200.vtk")

    # mtime esplicito: due scritture ravvicinate possono cadere nello stesso
    # tick del filesystem e rendere il test casuale.
    os.utime(old, (time.time() - 60, time.time() - 60))
    os.utime(new, (time.time(), time.time()))

    assert latest_vtk(tmp_path) == new


def test_latest_vtk_is_none_without_output(tmp_path):
    assert latest_vtk(tmp_path) is None


def test_render_without_vtk_raises_a_readable_error(tmp_path):
    # Nessun file: l'errore deve dire cosa manca, non importare VTK per poi
    # fallire dentro pyvista.
    with pytest.raises(RuntimeError, match="Nessun file VTK"):
        render_case_thumbnail(tmp_path)
