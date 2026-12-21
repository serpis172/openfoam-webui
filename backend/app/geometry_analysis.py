"""Analisi CAD e "Aero Intelligence Engine" (ROADMAP 3.1).

Funzioni pure su un file STL: nessun I/O di rete, testabili senza
OpenFOAM. Dato un STL e una velocita' di ingresso restituisce metriche
geometriche, riparazione opzionale, Reynolds, modello di turbolenza e
altezza della prima cella suggeriti, dominio e ``location_in_mesh``
sicuri (la causa piu' frequente di mesh a 0 celle era un punto fisso a
(0,0,0) che cadeva dentro la geometria).

Convenzione: il flusso va lungo +X (come inlet/outlet del blockMesh).
"""

from __future__ import annotations

import math
import shutil
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import trimesh

TURBULENT_RE = 5.0e3


@dataclass
class FlowInputs:
    velocity: float = 10.0  # m/s
    nu: float = 1.5e-5  # m2/s
    target_yplus: float = 1.0


def repair_mesh(mesh: trimesh.Trimesh) -> tuple[trimesh.Trimesh, list[str]]:
    """Chiude buchi semplici, riallinea le normali, rimuove facce degeneri."""
    actions: list[str] = []
    before_faces = len(mesh.faces)

    mesh.update_faces(mesh.nondegenerate_faces())
    mesh.update_faces(mesh.unique_faces())
    mesh.remove_unreferenced_vertices()
    if len(mesh.faces) != before_faces:
        actions.append(f"rimosse {before_faces - len(mesh.faces)} facce degeneri/duplicate")

    if not mesh.is_watertight:
        trimesh.repair.fill_holes(mesh)
        if mesh.is_watertight:
            actions.append("buchi chiusi")

    was_winding = mesh.is_winding_consistent
    trimesh.repair.fix_normals(mesh)
    if not was_winding and mesh.is_winding_consistent:
        actions.append("normali riallineate")
    if mesh.is_watertight and mesh.volume < 0:
        trimesh.repair.fix_inversion(mesh)
        actions.append("normali invertite corrette")
    return mesh, actions


def frontal_area(mesh: trimesh.Trimesh) -> float:
    """Area proiettata sul piano YZ (flusso lungo +X)."""
    try:
        return float(mesh.projected(normal=[1, 0, 0]).area)
    except Exception:
        ext = mesh.extents
        return float(ext[1] * ext[2])  # stima per eccesso: bounding box


def wall_distance_first_cell(re: float, velocity: float, nu: float, yplus: float) -> float:
    """Altezza della prima cella per un y+ target (stima lastra piana:
    Cf = 0.026 Re^-1/7, u_tau = U sqrt(Cf/2), y = y+ nu / u_tau)."""
    cf = 0.026 * re ** (-1.0 / 7.0)
    u_tau = velocity * math.sqrt(cf / 2.0)
    return yplus * nu / u_tau


def recommend_turbulence(re: float) -> tuple[str, bool, list[str]]:
    """(modello, laminare?, motivazioni)."""
    if re < TURBULENT_RE:
        return (
            "kOmegaSST",
            True,
            [
                f"Re = {re:.3g} < {TURBULENT_RE:.0g}: flusso tipicamente laminare/transizionale, "
                "si consiglia di partire da laminare"
            ],
        )
    return (
        "kOmegaSST",
        False,
        [
            f"Re = {re:.3g}: flusso turbolento",
            "k-omega SST: buon compromesso per strati limite e separazione (carrozzerie, profili con stallo)",
            "alternativa: Spalart-Allmaras per flussi aeronautici attaccati ad alto Re",
        ],
    )


def suggest_domain(bounds: np.ndarray, length: float) -> dict:
    (xmin, ymin, zmin), (xmax, ymax, zmax) = bounds
    width = ymax - ymin
    height = zmax - zmin
    side = 3.0 * max(width, height, 0.25 * length)
    dmin = [xmin - 3.0 * length, (ymin + ymax) / 2 - side, zmin - 2.0 * max(height, 0.1 * length)]
    dmax = [xmax + 6.0 * length, (ymin + ymax) / 2 + side, zmax + 3.0 * max(height, 0.1 * length)]
    # Coordinate consigliate intere (minimo per difetto, massimo per eccesso):
    # il dominio intero contiene sempre la geometria.
    return {
        "min": [float(math.floor(v)) for v in dmin],
        "max": [float(math.ceil(v)) for v in dmax],
    }


def safe_location_in_mesh(domain_min, domain_max, bounds) -> list[float]:
    """Punto dentro il dominio e FUORI dalla bounding box della geometria
    (quindi sicuramente fuori dalla geometria stessa, senza ray casting):
    angolo a monte del dominio, arretrato del 10% verso l'interno."""
    lo, hi = np.asarray(domain_min), np.asarray(domain_max)
    point = lo + 0.1 * (hi - lo)
    gmin, gmax = bounds
    if np.all(point >= gmin) and np.all(point <= gmax):  # dominio degenere
        point = lo + 0.02 * (hi - lo)
    return [float(v) for v in point]


def analyze_stl(path: Path, flow: FlowInputs, repair: bool = False) -> dict:
    mesh = trimesh.load_mesh(str(path), force="mesh")
    if not isinstance(mesh, trimesh.Trimesh) or len(mesh.faces) == 0:
        raise ValueError("Il file non contiene una superficie triangolata valida")

    watertight_before = bool(mesh.is_watertight)
    actions: list[str] = []
    repaired = False

    if repair and not watertight_before:
        mesh, actions = repair_mesh(mesh)
        repaired = bool(actions)
        if repaired:
            backup = path.parent / ".original" / path.name
            backup.parent.mkdir(exist_ok=True)
            if not backup.exists():
                shutil.copy2(path, backup)
            mesh.export(str(path))

    bounds = np.asarray(mesh.bounds)
    extents = np.asarray(mesh.extents)
    length = float(extents[0])  # lungo il flusso
    warnings: list[str] = []

    if length <= 0:
        raise ValueError("Geometria con estensione nulla lungo X")

    if not mesh.is_watertight:
        warnings.append(
            "La superficie non e' chiusa (watertight): snappyHexMesh puo' perdere la "
            "geometria o produrre 0 celle. Usa 'Ripara' o correggi il CAD."
        )
    if mesh.is_watertight and mesh.volume < 0:
        warnings.append("Normali rivolte verso l'interno: la mesh risulterebbe invertita.")
    if length > 50.0:
        warnings.append(
            f"Estensione X = {length:g}: la geometria sembra in millimetri, ma OpenFOAM lavora in metri. "
            "Scala il CAD per 0.001 prima di usarlo."
        )

    re = flow.velocity * length / flow.nu
    model, laminar, reasons = recommend_turbulence(re)
    y1 = wall_distance_first_cell(re, flow.velocity, flow.nu, 1.0)
    y30 = wall_distance_first_cell(re, flow.velocity, flow.nu, 30.0)
    first_layer = y1 if flow.target_yplus <= 5 else y30

    domain = suggest_domain(bounds, length)
    location = safe_location_in_mesh(domain["min"], domain["max"], bounds)
    d_ext = np.asarray(domain["max"]) - np.asarray(domain["min"])
    area = frontal_area(mesh)
    blockage = area / float(d_ext[1] * d_ext[2])

    # dimensione cella base: ~ L/20; livello di superficie tale che la cella
    # a parete sia ~ L/150 (limiti 2..6 per non esplodere in celle)
    base = length / 20.0
    level = int(min(6, max(2, round(math.log2(base / (length / 150.0))))))
    cells = [max(1, int(round(float(e) / base))) for e in d_ext]

    if blockage > 0.05:
        warnings.append(f"Bloccaggio {blockage:.1%} > 5%: il dominio e' stretto e falsa le forze.")

    return {
        "file": path.name,
        "repair": {
            "requested": repair,
            "applied": repaired,
            "actions": actions,
            "watertight_before": watertight_before,
            "watertight_after": bool(mesh.is_watertight),
        },
        "metrics": {
            "vertices": int(len(mesh.vertices)),
            "faces": int(len(mesh.faces)),
            "bounding_box": {
                "min": [float(v) for v in bounds[0]],
                "max": [float(v) for v in bounds[1]],
            },
            "extents": [float(v) for v in extents],
            "characteristic_length": length,
            "frontal_area": area,
            "surface_area": float(mesh.area),
            "volume": float(abs(mesh.volume)) if mesh.is_watertight else None,
            "watertight": bool(mesh.is_watertight),
        },
        "flow": {
            "velocity": flow.velocity,
            "nu": flow.nu,
            "reynolds": re,
            "regime": "laminar" if laminar else "turbulent",
            "turbulence_model": model,
            "laminar": laminar,
            "reasons": reasons,
            "first_cell_height_yplus1": y1,
            "first_cell_height_yplus30": y30,
            "suggested_first_layer_thickness": first_layer,
        },
        "suggested": {
            "domain_min": domain["min"],
            "domain_max": domain["max"],
            "location_in_mesh": location,
            "base_cell_size": base,
            "cells": cells,
            "surface_refinement": level,
            "blockage_ratio": blockage,
        },
        "warnings": warnings,
    }
