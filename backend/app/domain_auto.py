"""Dominio computazionale calcolato dal bounding box di una geometria.

Un dominio si dimensiona rispetto all'oggetto, non in metri assoluti: per un
profilo alare da 1 m servono metri, per un modello in scala 1:10 servono
decimetri. Le regole qui sotto sono quelle classiche del calcolo esterno:

  * a monte (upstream) almeno 1 lunghezza di riferimento, cosi' il flusso
    entra gia' sviluppato invece che "nato" sulla faccia di ingresso;
  * a valle (downstream) 3-5 lunghezze, perche' la scia ha bisogno di spazio
    per dissipare prima di incontrare il contorno di uscita;
  * lateralmente e verticalmente almeno mezza geometria per lato, con un
    margine che eviti di confinare il flusso attorno all'oggetto.

La lunghezza di riferimento e' l'estensione in x (la direzione del flusso:
`inlet` e' la faccia x-min, vedi app/cfmesh_domain.py). Se l'oggetto non ha
estensione in x - una piastra normale al flusso - si usa la media delle altre
due, che e' la dimensione "frontale" del corpo.

Il rapporto di blocco (area frontale dell'oggetto / area frontale del
dominio) viene restituito insieme al dominio: oltre il 5-10% il risultato
numerico comincia a dipendere dai contorni, ed e' meglio dirlo nella UI che
lasciarlo scoprire dopo tre ore di calcolo.
"""

from __future__ import annotations

import math
from pathlib import Path

from app.cfmesh_domain import read_stl

DEFAULT_UPSTREAM = 1.0
DEFAULT_DOWNSTREAM = 3.0
DEFAULT_LATERAL = 1.0
DEFAULT_VERTICAL = 1.0
# Celle per lunghezza di riferimento usate quando l'utente non indica una
# dimensione di cella: 30 e' un compromesso tra una mesh guardabile e un
# meshing che finisce in pochi minuti.
DEFAULT_CELLS_PER_REFERENCE = 30
MAX_CELLS_PER_AXIS = 2000


def stl_bounds(path: Path) -> tuple[list[float], list[float]]:
    """Bounding box dei vertici di uno STL (ASCII o binario, vedi read_stl).

    Usa i vertici dei triangoli, non le normali: uno STL puo' avere normali
    incoerenti senza che la geometria sia sbagliata.
    """

    triangles = read_stl(path)
    if not triangles:
        raise ValueError(f"Lo STL {path.name} non contiene triangoli leggibili")

    low = [float("inf")] * 3
    high = [float("-inf")] * 3

    for triangle in triangles:
        for point in triangle:
            for axis in range(3):
                low[axis] = min(low[axis], point[axis])
                high[axis] = max(high[axis], point[axis])

    return low, high


def suggest_domain(
    bounds_min: list[float],
    bounds_max: list[float],
    upstream: float = DEFAULT_UPSTREAM,
    downstream: float = DEFAULT_DOWNSTREAM,
    lateral: float = DEFAULT_LATERAL,
    vertical: float = DEFAULT_VERTICAL,
    cell_size: float | None = None,
) -> dict:
    """Dominio box attorno a un bounding box, con i conteggi di celle.

    I moltiplicatori sono in lunghezze di riferimento, non in metri: cambiando
    scala alla geometria il dominio scala con lei. `cell_size` in metri
    sovrascrive il calcolo automatico (30 celle per lunghezza di riferimento).
    """

    if len(bounds_min) != 3 or len(bounds_max) != 3:
        raise ValueError("Il bounding box deve avere tre componenti per lato")

    if any(high < low for low, high in zip(bounds_min, bounds_max)):
        raise ValueError("Bounding box non valido: un massimo e' minore del minimo")

    span = [high - low for low, high in zip(bounds_min, bounds_max)]

    # Estensione nulla su un asse e' legittima (una piastra normale al flusso
    # ha spessore 0 in x): solo un oggetto puntiforme non ha un dominio.
    if max(span) <= 1e-9:
        raise ValueError("Bounding box degenere: la geometria non ha estensione su nessun asse")

    if any(value < 0 for value in (upstream, downstream, lateral, vertical)):
        raise ValueError("I margini del dominio non possono essere negativi")

    # Direzione del flusso = x. Oggetto senza estensione in x: si usa la
    # dimensione frontale media.
    reference = span[0] if span[0] > 1e-9 else (span[1] + span[2]) / 2

    if reference <= 1e-9:
        raise ValueError(
            "La geometria non ha una dimensione utilizzabile come lunghezza di riferimento"
        )

    center = [(low + high) / 2 for low, high in zip(bounds_min, bounds_max)]

    domain_min = [
        bounds_min[0] - upstream * reference,
        center[1] - max(span[1] / 2, lateral * reference),
        center[2] - max(span[2] / 2, vertical * reference),
    ]
    domain_max = [
        bounds_max[0] + downstream * reference,
        center[1] + max(span[1] / 2, lateral * reference),
        center[2] + max(span[2] / 2, vertical * reference),
    ]

    size = cell_size if cell_size and cell_size > 0 else reference / DEFAULT_CELLS_PER_REFERENCE

    cells = [
        min(MAX_CELLS_PER_AXIS, max(1, round((high - low) / size)))
        for low, high in zip(domain_min, domain_max)
    ]

    span_y = domain_max[1] - domain_min[1]
    span_z = domain_max[2] - domain_min[2]
    blockage = (span[1] * span[2]) / (span_y * span_z) if span_y > 0 and span_z > 0 else 0.0

    # Coordinate consigliate intere: il minimo arrotonda per difetto e il
    # massimo per eccesso, cosi' il dominio intero contiene sempre la
    # geometria. Restano modificabili a mano con massimo 3 decimali nella UI.
    suggested_min = [math.floor(value) for value in domain_min]
    suggested_max = [math.ceil(value) for value in domain_max]

    return {
        "bounds_min": [round(value, 6) for value in bounds_min],
        "bounds_max": [round(value, 6) for value in bounds_max],
        "reference_length": round(reference, 6),
        "domain_min": suggested_min,
        "domain_max": suggested_max,
        "cells": cells,
        "cell_size": round(size, 8),
        "blockage_ratio": round(blockage, 6),
    }


def suggest_domain_from_file(
    path: Path,
    upstream: float = DEFAULT_UPSTREAM,
    downstream: float = DEFAULT_DOWNSTREAM,
    lateral: float = DEFAULT_LATERAL,
    vertical: float = DEFAULT_VERTICAL,
    cell_size: float | None = None,
) -> dict:
    """Come `suggest_domain`, leggendo il bounding box direttamente dall'STL."""

    bounds_min, bounds_max = stl_bounds(path)
    suggestion = suggest_domain(
        bounds_min,
        bounds_max,
        upstream=upstream,
        downstream=downstream,
        lateral=lateral,
        vertical=vertical,
        cell_size=cell_size,
    )
    suggestion["stl_file"] = path.name
    return suggestion
