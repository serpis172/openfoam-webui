"""Analisi geometrica di uno STL, lato server (ROADMAP 3.1).

Perche' qui e non nel browser: area frontale, volume e chiusura della
superficie richiedono tutti i triangoli, e il file sta sul server. Il
frontend vede solo i byte che ha appena caricato e, dopo un reload, non li
ha piu'.

Niente `trimesh`: serve una manciata di metriche e un controllo di
manifoldita', non un motore CAD. Le stesse routine girano in test (STL
sintetici) e in produzione.

Cosa viene calcolato:

  * bounding box e lunghezza caratteristica nella direzione del flusso (x,
    come `inlet` in cfmesh_domain.py);
  * area della superficie e volume (somma dei volumi con segno dei tetraedri
    rispetto all'origine: il segno dice anche se le normali puntano fuori);
  * **area frontale**, cioe' l'area della sagoma proiettata sul piano y-z.
    Per una superficie chiusa vale meta' della somma dei valori assoluti
    delle proiezioni dei triangoli (ogni triangolo compare una volta sul
    lato "davanti" e una sul lato "dietro"); per una superficie aperta il
    numero e' una stima per eccesso, e viene segnalato;
  * controllo topologico: spigoli aperti (buchi), spigoli non-manifold
    (piu' di due triangoli), triangoli degeneri, triangoli duplicati e
    spigoli con orientamento incoerente (due triangoli che percorrono lo
    stesso spigolo nello stesso verso = una normale invertita).

La riparazione non inventa geometria: salda i vertici coincidenti (un STL
"sporco" duplica i vertici ad ogni triangolo, quindi il controllo
topologico su coordinate grezze non direbbe nulla), scarta i triangoli
degeneri e duplicati, propaga un orientamento coerente e, se il volume
risulta negativo, ribalta l'intera superficie. I buchi **non** vengono
tappati: chiuderli automaticamente su un CAD sconosciuto produce facce che
nessuno ha disegnato. Se dopo la riparazione restano bordi aperti, l'analisi
lo dice e la UI consiglia di chiudere il modello nel CAD.

Limite dichiarato: oltre `MAX_TOPOLOGY_TRIANGLES` l'analisi topologica viene
saltata (un dizionario per spigolo costerebbe piu' memoria del file). Bbox,
aree, volume e area frontale restano calcolati, e il risultato ha
`topology_checked: false`.
"""

from __future__ import annotations

import math
from pathlib import Path

from app.cfmesh_domain import read_stl

Point = tuple[float, float, float]
Triangle = tuple[Point, Point, Point]

# ~400k triangoli: 1.2M spigoli, gia' ~200 MB di dizionari Python. Sopra
# questa soglia si rinuncia alla topologia, non alle metriche.
MAX_TOPOLOGY_TRIANGLES = 400_000

# Tolleranza di saldatura: 1e-6 m = 1 micrometro. Un STL esportato da un CAD
# in metri duplica i vertici esattamente (stesse cifre), quindi una
# tolleranza cosi' stretta non unisce vertici distinti.
WELD_DECIMALS = 6

# Un triangolo con area sotto questa frazione dell'area media e' degenere
# (tre vertici allineati o coincidenti).
DEGENERATE_RATIO = 1e-9


def _sub(a: Point, b: Point) -> Point:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _cross(u: Point, v: Point) -> Point:
    return (
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    )


def _dot(u: Point, v: Point) -> float:
    return u[0] * v[0] + u[1] * v[1] + u[2] * v[2]


def _norm(u: Point) -> float:
    return math.sqrt(_dot(u, u))


def _area_twice(triangle: Triangle) -> float:
    a, b, c = triangle
    return _norm(_cross(_sub(b, a), _sub(c, a)))


def _signed_volume(triangle: Triangle) -> float:
    a, b, c = triangle
    return _dot(a, _cross(b, c)) / 6.0


def _vertex_key(point: Point, decimals: int = WELD_DECIMALS) -> Point:
    # + 0.0 trasforma -0.0 in 0.0: due vertici "uguali" non devono finire in
    # chiavi diverse solo per il segno dello zero.
    return (
        round(point[0], decimals) + 0.0,
        round(point[1], decimals) + 0.0,
        round(point[2], decimals) + 0.0,
    )


def _edge_key(a: Point, b: Point) -> tuple[Point, Point]:
    return (a, b) if a <= b else (b, a)


def _bounds(triangles: list[Triangle]) -> tuple[list[float], list[float]]:
    low = [math.inf] * 3
    high = [-math.inf] * 3

    for triangle in triangles:
        for point in triangle:
            for axis in range(3):
                if point[axis] < low[axis]:
                    low[axis] = point[axis]
                if point[axis] > high[axis]:
                    high[axis] = point[axis]

    return low, high


def _topology(triangles: list[Triangle]) -> dict:
    """Spigoli aperti/non-manifold, duplicati e orientamento incoerente."""

    welded = [tuple(_vertex_key(point) for point in triangle) for triangle in triangles]

    counts: dict[tuple[Point, Point], int] = {}
    balance: dict[tuple[Point, Point], int] = {}

    for a, b, c in welded:
        for start, end in ((a, b), (b, c), (c, a)):
            key = _edge_key(start, end)
            counts[key] = counts.get(key, 0) + 1
            balance[key] = balance.get(key, 0) + (1 if start <= end else -1)

    boundary = 0
    non_manifold = 0
    inconsistent = 0

    for key, count in counts.items():
        if count == 1:
            boundary += 1
        elif count > 2:
            non_manifold += 1
        elif abs(balance[key]) == 2:
            # Due triangoli che percorrono lo spigolo nello stesso verso:
            # uno dei due ha la normale invertita.
            inconsistent += 1

    seen: set[tuple[Point, ...]] = set()
    duplicates = 0
    for triangle in welded:
        key = tuple(sorted(triangle))
        if key in seen:
            duplicates += 1
        else:
            seen.add(key)

    return {
        "boundary_edges": boundary,
        "non_manifold_edges": non_manifold,
        "inconsistent_edges": inconsistent,
        "duplicate_triangles": duplicates,
    }


def analyse(
    triangles: list[Triangle],
    *,
    stl_file: str | None = None,
    flux_axis: int = 0,
    check_topology: bool = True,
) -> dict:
    """Metriche geometriche di una lista di triangoli.

    Il risultato e' un dizionario pronto per l'API: la UI mostra i numeri e
    `advice` spiega cosa non va, invece di lasciare all'utente il compito di
    dedurlo da un meshing che fallisce.
    """

    if not triangles:
        raise ValueError("Lo STL non contiene triangoli leggibili")

    low, high = _bounds(triangles)
    span = [high[axis] - low[axis] for axis in range(3)]

    area = 0.0
    volume = 0.0
    projected = 0.0
    degenerate = 0
    max_area_twice = max((_area_twice(t) for t in triangles), default=0.0)
    degenerate_area_twice = max_area_twice * DEGENERATE_RATIO

    for triangle in triangles:
        area_twice = _area_twice(triangle)
        if area_twice <= degenerate_area_twice:
            degenerate += 1
            continue

        area += area_twice / 2.0
        volume += _signed_volume(triangle)

        # Area proiettata sul piano perpendicolare alla direzione del flusso
        # (x -> y-z): A * |n_x|, con A = area del triangolo.
        u = _sub(triangle[1], triangle[0])
        v = _sub(triangle[2], triangle[0])
        normal = _cross(u, v)
        # |n_x| = |n . x_hat| e il cross prodotto ha gia' la lunghezza pari a
        # 2 * area, quindi la proiezione e' direttamente |n_x| / 2.
        projected += abs(normal[flux_axis]) / 2.0

    if span[flux_axis] > 1e-9:
        reference = span[flux_axis]
    else:
        others = [span[axis] for axis in range(3) if axis != flux_axis]
        reference = sum(others) / 2.0

    result: dict = {
        "stl_file": stl_file,
        "triangles": len(triangles),
        "vertices": len({_vertex_key(p) for t in triangles for p in t}),
        "bounds_min": [round(value, 6) for value in low],
        "bounds_max": [round(value, 6) for value in high],
        "size": [round(value, 6) for value in span],
        "surface_area": round(area, 6),
        "volume": round(abs(volume), 6),
        "frontal_area": round(projected / 2.0, 6),
        "characteristic_length": round(reference, 6),
        "degenerate_triangles": degenerate,
        "orientation_outward": volume >= 0,
        "topology_checked": check_topology and len(triangles) <= MAX_TOPOLOGY_TRIANGLES,
    }

    if result["topology_checked"]:
        topology = _topology(triangles)
        result.update(topology)
        result["closed"] = (
            topology["boundary_edges"] == 0
            and topology["non_manifold_edges"] == 0
        )
    else:
        # Con troppi triangoli il controllo per spigolo non e' stato fatto:
        # "closed" resta None, non False (False vorrebbe dire "ho guardato e
        # non e' chiuso").
        result.update(
            {
                "boundary_edges": None,
                "non_manifold_edges": None,
                "inconsistent_edges": None,
                "duplicate_triangles": None,
                "closed": None,
            }
        )

    result["advice"] = _advice(result)
    return result


def _advice(result: dict) -> list[str]:
    advice: list[str] = []

    if result["closed"] is False:
        advice.append(
            f"La superficie non e' chiusa ({result['boundary_edges']} bordi aperti): "
            "snappyHexMesh e cfMesh richiedono un volume chiuso. Chiudi i buchi nel CAD "
            "o usa la riparazione per verificare se restano solo vertici duplicati."
        )

    if result["non_manifold_edges"]:
        advice.append(
            f"{result['non_manifold_edges']} spigoli hanno piu' di due triangoli: "
            "il mesher non sa quale lato sia fluido e quale solido."
        )

    if result["inconsistent_edges"]:
        advice.append(
            f"{result['inconsistent_edges']} spigoli hanno triangoli con normale invertita "
            "(superficie 'a fisarmonica'): il volume puo' risultare sbagliato. Usa la riparazione."
        )

    if result["degenerate_triangles"]:
        advice.append(
            f"{result['degenerate_triangles']} triangoli hanno area nulla: non aggiungono "
            "geometria e vanno rimossi."
        )

    if result["duplicate_triangles"]:
        advice.append(
            f"{result['duplicate_triangles']} triangoli sono duplicati: due facce coincidenti "
            "confondono il mesher."
        )

    if not result["orientation_outward"]:
        advice.append(
            "Il volume con segno e' negativo: le normali puntano dentro l'oggetto. "
            "Molti mesher lo tollerano, la riparazione le ribalta."
        )

    if result["topology_checked"] is False:
        advice.append(
            "Geometria molto grande: il controllo di chiusura e' stato saltato per "
            "non occupare memoria. Verifica il modello nel CAD."
        )

    return advice


def analyse_stl(path: Path, *, flux_axis: int = 0) -> dict:
    triangles = read_stl(path)
    if not triangles:
        raise ValueError(f"Lo STL {path.name} non contiene triangoli leggibili")

    return analyse(triangles, stl_file=path.name, flux_axis=flux_axis)


def repair(triangles: list[Triangle]) -> tuple[list[Triangle], dict]:
    """Salda, scarta duplicati/degeneri, orienta le normali.

    Restituisce i triangoli riparati e un riepilogo di cosa e' cambiato, in
    modo che la UI possa dire "rimossi 120 duplicati, 3 triangoli degeneri,
    normali riorientate" invece di un generico "riparato".
    """

    if not triangles:
        raise ValueError("Lo STL non contiene triangoli leggibili")

    summary = {
        "input_triangles": len(triangles),
        "degenerate_removed": 0,
        "duplicate_removed": 0,
        "flipped_triangles": 0,
        "welded_vertices": 0,
    }

    max_area_twice = max((_area_twice(t) for t in triangles), default=0.0)
    threshold = max_area_twice * DEGENERATE_RATIO

    # 1. Saldatura: chiavi sui vertici arrotondati.
    welded = [tuple(_vertex_key(p) for p in triangle) for triangle in triangles]
    before = len({p for t in triangles for p in t})
    after = len({p for t in welded for p in t})
    summary["welded_vertices"] = before - after

    # 2. Triangoli degeneri (vertici coincidenti dopo la saldatura).
    kept: list[list[Point]] = []
    seen: set[tuple[Point, ...]] = set()

    for triangle in welded:
        if len(set(triangle)) < 3:
            summary["degenerate_removed"] += 1
            continue

        if _area_twice(triangle) <= threshold:
            summary["degenerate_removed"] += 1
            continue

        key = tuple(sorted(triangle))
        if key in seen:
            summary["duplicate_removed"] += 1
            continue

        seen.add(key)
        kept.append(list(triangle))

    if not kept:
        raise ValueError("Dopo la pulizia non resta nessun triangolo utilizzabile")

    # 3. Orientamento coerente per propagazione sui vicini, componente per
    # componente: un STL puo' contenere piu' solidi disgiunti (ala +
    # fusoliera, ruote, ...) e ciascuno ha il proprio verso. Partire sempre
    # dal triangolo 0 lascerebbe le altre componenti come sono arrivate.
    edge_map: dict[tuple[Point, Point], list[tuple[int, int]]] = {}

    for index, triangle in enumerate(kept):
        a, b, c = triangle
        for start, end in ((a, b), (b, c), (c, a)):
            key = _edge_key(start, end)
            edge_map.setdefault(key, []).append(
                (index, 1 if start <= end else -1)
            )

    flipped = [False] * len(kept)
    visited: set[int] = set()
    components: list[list[int]] = []

    for seed in range(len(kept)):
        if seed in visited:
            continue

        visited.add(seed)
        stack = [seed]
        component = [seed]

        while stack:
            index = stack.pop()
            a, b, c = kept[index]

            for start, end in ((a, b), (b, c), (c, a)):
                key = _edge_key(start, end)
                direction = 1 if start <= end else -1

                for neighbour, original_direction in edge_map[key]:
                    if neighbour in visited:
                        continue

                    current_direction = (
                        -original_direction if flipped[neighbour] else original_direction
                    )

                    # Su una superficie orientata i due triangoli percorrono
                    # lo spigolo in versi opposti: prodotto -1. Se e' +1 il
                    # vicino va ribaltato (anche se era gia' stato ribaltato
                    # prima: lo stato corrente e' quello che conta).
                    if direction * current_direction == 1:
                        kept[neighbour][1], kept[neighbour][2] = (
                            kept[neighbour][2],
                            kept[neighbour][1],
                        )
                        flipped[neighbour] = not flipped[neighbour]

                    visited.add(neighbour)
                    component.append(neighbour)
                    stack.append(neighbour)

        components.append(component)

    # 4. Ogni componente si orienta con il proprio volume con segno: la
    # propagazione garantisce che i vicini siano coerenti, non che puntino
    # fuori. Per una componente aperta il volume con segno dipende
    # dall'origine e il criterio e' solo indicativo; la riparazione non la
    # chiude, e `closed: false` nell'analisi lo dice.
    inverted_components = 0

    for component in components:
        volume = sum(_signed_volume(tuple(kept[index])) for index in component)
        if volume >= 0:
            continue

        inverted_components += 1
        for index in component:
            kept[index][1], kept[index][2] = kept[index][2], kept[index][1]
            flipped[index] = not flipped[index]

    summary["components"] = len(components)
    summary["inverted_components"] = inverted_components
    summary["flipped_triangles"] = sum(1 for value in flipped if value)

    return [tuple(t) for t in kept], summary  # type: ignore[misc]


def write_ascii_stl(path: Path, triangles: list[Triangle], name: str = "repaired") -> Path:
    """STL ASCII con normali ricalcolate dai vertici.

    La normale scritta nel file serve solo ai programmi che la leggono come
    dato: quella vera la ricava ogni mesher dal prodotto vettoriale. La
    scriviamo corretta perche' il file deve essere leggibile in ParaView.
    """

    lines = [f"solid {name}"]

    for triangle in triangles:
        a, b, c = triangle
        normal = _cross(_sub(b, a), _sub(c, a))
        length = _norm(normal)
        if length > 0:
            normal = (normal[0] / length, normal[1] / length, normal[2] / length)
        else:
            normal = (0.0, 0.0, 0.0)

        lines.append(f"  facet normal {normal[0]:.9g} {normal[1]:.9g} {normal[2]:.9g}")
        lines.append("    outer loop")
        for point in (a, b, c):
            lines.append(f"      vertex {point[0]:.9g} {point[1]:.9g} {point[2]:.9g}")
        lines.append("    endloop")
        lines.append("  endfacet")

    lines.append(f"endsolid {name}")

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path
