"""Miniature automatiche dei risultati (ROADMAP 5.2).

Alla fine di ogni run il worker renderizza un piano di taglio a meta'
dominio colorato per pressione e velocita', e lo salva come PNG in
``postProcessing/``. La Dashboard le mostra come anteprima del caso senza
dover aprire il viewer 3D.

Richiede un display (anche virtuale): il worker parte sotto ``xvfb-run``
(vedi worker/Dockerfile). Se il rendering non e' disponibile l'errore
sale al chiamante, che lo registra in ``thumbnails_error`` senza far
fallire la run.
"""

from __future__ import annotations

import re
from pathlib import Path

import numpy as np
import pyvista as pv

THUMB_SIZE = (480, 320)
THUMB_FIELDS = ("p", "U")


def _time_of(path: Path) -> float:
    """Tempo OpenFOAM dedotto dal percorso: VTK/case_100/internal.vtu,
    VTK/case_100.vtm, VTK/100/x.vtk."""
    for part in reversed(path.parts):
        m = re.search(r"(?:^|_)(\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)(?:\.vt\w+)?$", part)
        if m:
            return float(m.group(1))
    return 0.0


def find_internal_meshes(case_dir: Path) -> list[Path]:
    """File VTK del volume interno (non le patch di bordo), ordinati per tempo.
    Stessa regola di backend/app/results_service.py::internal_mesh_files."""
    vtk_dir = case_dir / "VTK"
    files = [
        p
        for p in vtk_dir.glob("**/*")
        if p.is_file()
        and p.suffix in {".vtu", ".vtk"}
        and "boundary" not in p.parts
        and "allPatches" not in p.name
    ]
    internal = [p for p in files if "internal" in p.name.lower()]
    chosen = internal or [p for p in files if p.parent == vtk_dir] or files
    return sorted(chosen, key=_time_of)


def render_thumbnails(case_dir: Path, fields=THUMB_FIELDS) -> list[str]:
    meshes = find_internal_meshes(case_dir)
    if not meshes:
        raise FileNotFoundError("nessun file VTK del volume interno da renderizzare")

    loaded = pv.read(str(meshes[-1]))
    mesh = loaded.combine() if isinstance(loaded, pv.MultiBlock) else loaded
    if mesh.n_cells == 0:
        raise ValueError("mesh vuota")

    # piano Y a meta' dominio; se il dominio e' sottile in Y (caso 2D) si
    # ripiega sul piano Z, che e' quello che contiene il flusso
    xmin, xmax, ymin, ymax, zmin, zmax = mesh.bounds
    normal, origin = "y", mesh.center
    if (ymax - ymin) < 1e-6 * max(xmax - xmin, zmax - zmin, 1e-12):
        normal = "z"
    sliced = mesh.slice(normal=normal, origin=origin)
    if sliced.n_cells == 0:
        sliced = mesh.extract_surface()

    out_dir = case_dir / "postProcessing"
    out_dir.mkdir(exist_ok=True)
    written: list[str] = []

    for field in fields:
        arrays = set(sliced.point_data.keys()) | set(sliced.cell_data.keys())
        if field not in arrays:
            continue
        scalars = field
        if field == "U":
            data = sliced.point_data.get("U", sliced.cell_data.get("U"))
            if data is not None and np.ndim(data) == 2:
                sliced["|U|"] = np.linalg.norm(data, axis=1)
                scalars = "|U|"

        plotter = pv.Plotter(off_screen=True, window_size=list(THUMB_SIZE))
        try:
            plotter.set_background("#071013")
            plotter.add_mesh(
                sliced,
                scalars=scalars,
                cmap="turbo",
                show_scalar_bar=False,
            )
            plotter.camera_position = "xz" if normal == "y" else "xy"
            plotter.reset_camera()
            target = out_dir / f"thumb_{field}.png"
            plotter.screenshot(str(target))
            written.append(target.name)
        finally:
            plotter.close()

    if not written:
        raise ValueError(f"nessuno dei campi {list(fields)} presente nel risultato")
    return written
