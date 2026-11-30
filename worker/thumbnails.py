"""Screenshot dei risultati per la dashboard (ROADMAP 5.2).

La dashboard mostrava solo un cubo segnaposto: per capire se una run fosse
andata bene bisognava aprire il viewer. Qui, al termine della simulazione, il
worker rende una sezione del campo di pressione con pyvista (gia' dipendenza
del preview mesh) e la salva in `postProcessing/thumbnail.png`.

Il rendering e' **best-effort**: in un container senza display puo' fallire
(manca xvfb, driver OpenGL, oppure il caso non ha campi). In quel caso il job
scrive `thumbnail_error` nel report e finisce comunque: un'anteprima mancante
non e' un motivo per dichiarare fallita una simulazione che ha risolto.

Il PNG serve alla UI via `GET /api/jobs/case/{id}/thumbnail`, che restituisce
semplicemente il file: nessuna immagine viene generata on-demand sul server
web, quindi una dashboard con 50 casi non avvia 50 render.
"""

from __future__ import annotations

import os
from pathlib import Path

THUMBNAIL_NAME = "thumbnail.png"
# 16:9 e' la proporzione della card della dashboard; il doppio della
# risoluzione mostrata, cosi' resta leggibile su schermi HiDPI.
WINDOW_SIZE = (960, 540)

# Sfondo del viewport: la palette della roadmap (sezione 0), cosi'
# l'anteprima non e' un rettangolo bianco in mezzo a una UI scura.
BACKGROUND = "#071013"
FIELD_PREFERENCE = ("p", "U", "k", "omega", "T")


def latest_vtk(case_dir: Path) -> Path | None:
    """File VTK piu' recente del caso (foamToVTK li scrive in VTK/)."""

    candidates = [
        path
        for pattern in ("VTK/**/*.vtk", "VTK/**/*.vtu", "VTK/**/*.vtp")
        for path in case_dir.glob(pattern)
        if path.is_file()
    ]

    if not candidates:
        return None

    return max(candidates, key=lambda path: path.stat().st_mtime_ns)


def _pick_field(slice_mesh, preferred: str) -> str | None:
    names = list(getattr(slice_mesh, "array_names", []) or [])

    if preferred in names:
        return preferred

    for name in FIELD_PREFERENCE:
        if name in names:
            return name

    return names[0] if names else None


def _start_xvfb() -> None:
    """Su Linux headless VTK ha bisogno di un display anche in off_screen.

    `pyvista.start_xvfb()` lancia xvfb-run: se xvfb non e' installato
    solleva, e il chiamante tratta l'errore come "anteprima non
    disponibile" invece di far fallire il job.
    """

    if os.name != "posix" or os.environ.get("DISPLAY"):
        return

    import pyvista as pv

    starter = getattr(pv, "start_xvfb", None)
    if starter is not None:
        starter()


def render_case_thumbnail(case_dir: Path, field: str = "p") -> dict:
    """Rende una sezione del campo `field` e la salva come PNG.

    Solleva se non c'e' nulla da disegnare: il chiamante decide se
    l'anteprima mancante e' un errore (job "solo mesh") o solo un extra.
    """

    target = case_dir / "postProcessing" / THUMBNAIL_NAME
    source = latest_vtk(case_dir)

    if source is None:
        raise RuntimeError(
            "Nessun file VTK nel caso: l'anteprima si genera dopo foamToVTK."
        )

    _start_xvfb()

    import pyvista as pv

    pv.OFF_SCREEN = True

    mesh = pv.read(str(source))
    if mesh.n_points == 0:
        raise RuntimeError(f"Il file {source.name} non contiene punti")

    # Sezione passante per il centro: un piano z mostra l'oggetto di lato
    # (x-y), che e' la vista in cui si legge la scia.
    for axis in ("z", "y", "x"):
        section = mesh.slice(normal=axis, origin=mesh.center)
        if section.n_points > 0:
            break
    else:
        raise RuntimeError(f"Impossibile sezionare {source.name}: nessun piano produce punti")

    scalar = _pick_field(section, field)

    plotter = pv.Plotter(off_screen=True, window_size=list(WINDOW_SIZE))
    try:
        plotter.set_background(BACKGROUND)
        plotter.add_mesh(
            section,
            scalars=scalar,
            cmap="coolwarm",
            show_scalar_bar=scalar is not None,
            scalar_bar_args={"title": scalar or "", "color": "#dddddd"},
            lighting=False,
        )
        plotter.add_mesh(mesh.outline(), color="#dddddd", opacity=0.4)
        # Camera frontale sul piano di sezione: per una sezione con normale z
        # si guarda lungo -z, cioe' la vista `xy`; per y la vista `xz`; per x
        # la vista `yz`.
        plotter.camera_position = {"z": "xy", "y": "xz", "x": "yz"}[axis]
        plotter.camera.zoom(1.15)
        plotter.screenshot(str(target))
    finally:
        plotter.close()

    return {
        "file": THUMBNAIL_NAME,
        "source": str(source.relative_to(case_dir)),
        "field": scalar,
        "plane": axis,
        "size": list(WINDOW_SIZE),
    }
