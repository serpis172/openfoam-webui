"""Conversione dell'output mesh di OpenFOAM (VTK) in un GLB leggero per il
preview WebGL lato client (three.js), piu' il controllo di degenerazione
della mesh (ROADMAP 1.3).

Vive nel worker (non in viz/) perche' e' il worker che ha appena generato
la mesh e ha gia' in mano il file VTK.

Scelta tecnica: il GLB si scrive con ``trimesh`` a partire dai buffer
numpy della superficie, SENZA passare da una finestra di rendering. La
versione precedente usava ``pv.Plotter(off_screen=True).export_gltf``:
i wheel VTK per Linux hanno bisogno di un display X anche "off screen",
e l'immagine del worker non ne aveva uno - il preview falliva sempre con
un errore di contesto OpenGL, nascosto dietro ``preview_error``.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pyvista as pv
import trimesh

# Frazione di celle con volume <= 0 oltre la quale la mesh e' dichiarata
# inutilizzabile. Anche UNA cella invertita fa divergere un solver, ma
# una soglia a 0 renderebbe fatale un singolo artefatto numerico
# trascurabile: qui si segnala sempre (warning) e si blocca oltre lo 0.1%.
NEGATIVE_VOLUME_FRACTION_LIMIT = 0.001


class DegenerateMeshError(RuntimeError):
    """La mesh e' inutilizzabile; ``issues`` spiega perche' in modo leggibile."""

    def __init__(self, issues: list[str]):
        super().__init__("; ".join(issues))
        self.issues = issues


def _read_single(path: Path) -> pv.DataSet:
    loaded = pv.read(str(path))
    return loaded.combine() if isinstance(loaded, pv.MultiBlock) else loaded


def inspect_mesh(mesh: pv.DataSet) -> dict:
    """Controllo geometrico PRIMA di qualunque conversione.

    Ritorna ``{"mesh_valid", "issues", "warnings", "n_cells", "n_points",
    "n_negative_volume_cells"}``. Non solleva mai: e' il chiamante a
    decidere se fermarsi (vedi ``export_mesh_preview``)."""
    issues: list[str] = []
    warnings: list[str] = []
    n_cells = int(mesh.n_cells)
    n_points = int(mesh.n_points)
    n_negative = 0

    if n_cells == 0:
        issues.append(
            "Mesh con 0 celle: la geometria non interseca il dominio oppure "
            "location_in_mesh cade dentro la geometria o fuori dal dominio."
        )
    elif n_points == 0:
        issues.append("Mesh senza punti.")
    else:
        try:
            sized = mesh.compute_cell_sizes(length=False, area=False, volume=True)
            volumes = np.asarray(sized.cell_data["Volume"])
            # solo i solidi 3D hanno un volume con segno significativo
            n_negative = int(np.count_nonzero(volumes < 0))
        except Exception as exc:  # mesh di sola superficie, tipi di cella misti
            warnings.append(f"Volume delle celle non calcolabile: {exc}")

        if n_negative:
            message = (
                f"{n_negative} celle con volume negativo (invertite): normali della "
                "superficie rovesciate o geometria auto-intersecante."
            )
            if n_negative / n_cells > NEGATIVE_VOLUME_FRACTION_LIMIT:
                issues.append(message)
            else:
                warnings.append(message)

    return {
        "mesh_valid": not issues,
        "issues": issues,
        "warnings": warnings,
        "n_cells": n_cells,
        "n_points": n_points,
        "n_negative_volume_cells": n_negative,
    }


def export_mesh_preview(
    vtk_file: Path,
    output_path: Path,
    max_triangles: int = 300_000,
) -> dict:
    """Legge un file VTK, estrae la sola superficie di confine, la decima
    se e' troppo pesante per un browser, la scrive come .glb.

    Solleva ``DegenerateMeshError`` (con la lista dei problemi) se la
    mesh e' vuota o degenere: il worker la trasforma in ``mesh_valid:
    false`` nel report invece di un'eccezione PyVista opaca / 500."""
    mesh = _read_single(vtk_file)
    report = inspect_mesh(mesh)
    if not report["mesh_valid"]:
        raise DegenerateMeshError(report["issues"])

    surface = mesh.extract_surface().triangulate()
    if surface.n_cells == 0:
        raise DegenerateMeshError(["La superficie estratta dalla mesh e' vuota."])

    decimated = False
    if surface.n_cells > max_triangles:
        # target_reduction: frazione (0-1) di triangoli da rimuovere
        surface = surface.decimate(1.0 - (max_triangles / surface.n_cells))
        decimated = True

    vertices = np.asarray(surface.points, dtype=np.float32)
    faces = surface.faces.reshape(-1, 4)[:, 1:]  # tutti triangoli: [3, a, b, c]
    output_path.parent.mkdir(parents=True, exist_ok=True)
    trimesh.Trimesh(vertices=vertices, faces=faces, process=False).export(str(output_path))

    return {
        "original_cells": report["n_cells"],
        "exported_triangles": int(faces.shape[0]),
        "decimated": decimated,
        "points": int(vertices.shape[0]),
        "warnings": report["warnings"],
    }
