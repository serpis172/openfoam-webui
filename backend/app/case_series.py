"""Serie temporali di un caso, esportabili in CSV.

Due sorgenti, entrambe gia' scritte dal worker:

  * `postProcessing/forces/<startTime>/forces.dat` — il function object
    `forces` (uno per timestep: forze e momenti su ogni patch elencata);
  * `postProcessing/residuals.json` — i residui finali per campo, raccolti da
    `worker/tasks.py::parse_residuals`.

Perche' un parser e non pyvista/pandas: il formato `forces.dat` e' testo
regolare scritto da OpenFOAM, e queste due funzioni sono l'unico punto in cui
il formato viene interpretato. Aggiungere pandas al backend per leggere 20
righe di numeri sarebbe una dipendenza in piu' da aggiornare per sempre.

Il CSV usa la virgola come separatore (Excel/`csv` standard) e un'intestazione
con i nomi delle colonne; i valori numerici non vengono arrotondati, cosi'
l'esportazione resta fedele a quello che ha scritto il solver.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

# Numeri nel formato di OpenFOAM: 1, -1.5, 1e-05, 1.5E+00.
_NUMBER = re.compile(r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?")


def _force_files(case_dir: Path) -> list[Path]:
    """Il file forces.dat piu' recente (un caso ru-run ne ha uno per restart)."""

    candidates = sorted((case_dir / "postProcessing/forces").glob("*/forces.dat"))
    return candidates


def parse_forces_text(text: str) -> list[dict]:
    """Come ``parse_forces`` ma da testo gia' letto (archivio run, report)."""
    series: list[dict] = []
    for line in text.splitlines():
        stripped = line.strip()

        if not stripped or stripped.startswith("#"):
            continue

        values = [float(match) for match in _NUMBER.findall(stripped)]
        # 1 tempo + 3 vettori di forza (9) + 3 vettori di momento (9).
        if len(values) < 19:
            continue

        time = values[0]
        force = values[1:10]
        moment = values[10:19]

        series.append(
            {
                "time": time,
                "fx": force[0] + force[3] + force[6],
                "fy": force[1] + force[4] + force[7],
                "fz": force[2] + force[5] + force[8],
                "mx": moment[0] + moment[3] + moment[6],
                "my": moment[1] + moment[4] + moment[7],
                "mz": moment[2] + moment[5] + moment[8],
            }
        )

    return series


def parse_forces(case_dir: Path) -> list[dict]:
    """Serie `time, fx..fz, mx..mz`.

    Ogni riga di dati di `forces.dat` ha la forma

        0.5 ((fx fy fz) (vx vy vz) (px py pz)) ((mx my mz) ...)

    cioe' tempo seguito da due terne di vettori (forze e momenti), ognuna
    scomposta in contributo di pressione, viscoso e poroso. Le componenti si
    sommano: e' la forza totale sulla patch, quella che interessa a Cd/Cl.
    Le righe di commento (`#`) e le righe spezzate non numeriche si saltano.
    """

    files = _force_files(case_dir)
    if not files:
        return []

    # L'ultimo restart e' quello che contiene la storia completa solo se il
    # caso non e' mai stato ripulito; prendere il piu' recente e' comunque
    # meglio che unire run diverse con lo stesso tempo.
    path = files[-1]
    return parse_forces_text(path.read_text(errors="ignore"))


def parse_residuals(case_dir: Path) -> dict[str, list[float]]:
    """Residui per campo da `postProcessing/residuals.json` (scritto dal worker)."""

    path = case_dir / "postProcessing/residuals.json"
    if not path.is_file():
        return {}

    try:
        data = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return {}

    if not isinstance(data, dict):
        return {}

    return {
        str(field): [float(value) for value in values if isinstance(value, (int, float))]
        for field, values in data.items()
        if isinstance(values, list)
    }


AXIS_INDEX = {"x": 0, "y": 1, "z": 2}


def _cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def center_of_pressure(force, moment, origin=(0.0, 0.0, 0.0)):
    """Punto di applicazione della risultante, rispetto all'origine del
    momento (`CofR` nei function objects).

    Il momento di una forza applicata in ``r`` vale ``M = r x F``. Il punto
    ``r = (F x M) / |F|^2`` e' la soluzione piu' vicina all'origine: e' il
    centro di pressione. Con forza nulla non esiste un punto unico e la
    funzione ritorna ``None`` (non un punto inventato).
    """
    fx, fy, fz = force
    denominator = fx * fx + fy * fy + fz * fz
    if denominator <= 0:
        return None
    cx, cy, cz = _cross(force, moment)
    return (
        origin[0] + cx / denominator,
        origin[1] + cy / denominator,
        origin[2] + cz / denominator,
    )


def moment_about(point, force, moment, origin=(0.0, 0.0, 0.0)):
    """Momento della stessa forza calcolato rispetto a ``point``.

    ``M_p = M_o - (r_p - r_o) x F``. Al centro di pressione la parte
    perpendicolare alla forza si annulla: quello che resta e' il momento
    di rollio attorno all'asse della forza. Serve come controllo di
    bilanciamento: se e' grande, forze e momenti non sono coerenti
    (origine sbagliata o function object incompleto).
    """
    lever = (
        point[0] - origin[0],
        point[1] - origin[1],
        point[2] - origin[2],
    )
    torque = _cross(lever, force)
    return tuple(moment[i] - torque[i] for i in range(3))


def force_coefficients(
    case_dir: Path,
    velocity: float,
    area: float = 1.0,
    rho: float = 1.225,
    chord: float = 1.0,
    origin=(0.0, 0.0, 0.0),
    drag_axis: str = "x",
    lift_axis: str = "z",
    moment_axis: str = "y",
) -> dict:
    """Serie di Cd, Cl, Cm piu' centro di pressione e bilanciamento.

    Coefficienti adimensionali con la convenzione classica
    ``C = F / (0.5 * rho * V^2 * A)``; il momento usa ``A * chord`` come
    lunghezza di riferimento. Il centro di pressione e il momento residuo
    si calcolano sull'ultimo campione (lo stato attuale del caso).
    """
    i_drag = AXIS_INDEX[drag_axis]
    i_lift = AXIS_INDEX[lift_axis]
    i_moment = AXIS_INDEX[moment_axis]

    rows = parse_forces(case_dir)
    dynamic_pressure = 0.5 * rho * velocity * velocity
    # Con V o area nulle i coefficienti non esistono: meglio nessun numero
    # che un infinito mostrato in un grafico.
    valid = dynamic_pressure > 0 and area > 0

    series = []
    for row in rows:
        force = (row["fx"], row["fy"], row["fz"])
        moment = (row["mx"], row["my"], row["mz"])
        series.append(
            {
                "time": row["time"],
                "fx": row["fx"],
                "fy": row["fy"],
                "fz": row["fz"],
                "mx": row["mx"],
                "my": row["my"],
                "mz": row["mz"],
                "cd": force[i_drag] / (dynamic_pressure * area) if valid else None,
                "cl": force[i_lift] / (dynamic_pressure * area) if valid else None,
                "cm": (
                    moment[i_moment] / (dynamic_pressure * area * chord)
                    if valid and chord > 0
                    else None
                ),
            }
        )

    center = None
    balance = None
    if rows:
        last = rows[-1]
        force = (last["fx"], last["fy"], last["fz"])
        moment = (last["mx"], last["my"], last["mz"])
        center = center_of_pressure(force, moment, origin)
        if center is not None:
            residual = moment_about(center, force, moment, origin)
            balance = {
                "moment": list(residual),
                "coefficient": (
                    max(abs(value) for value in residual) / (dynamic_pressure * area * chord)
                    if valid and chord > 0
                    else None
                ),
            }

    return {
        "reference": {
            "velocity": velocity,
            "area": area,
            "rho": rho,
            "chord": chord,
            "origin": list(origin),
            "drag_axis": drag_axis,
            "lift_axis": lift_axis,
            "moment_axis": moment_axis,
        },
        "samples": len(series),
        "series": series,
        "center_of_pressure": list(center) if center else None,
        "balance": balance,
    }


def forces_csv(case_dir: Path) -> str:
    rows = parse_forces(case_dir)
    header = "time,fx,fy,fz,mx,my,mz"

    if not rows:
        return header + "\n"

    lines = [header]
    for row in rows:
        lines.append(
            ",".join(
                [
                    f"{row['time']:.10g}",
                    f"{row['fx']:.10g}",
                    f"{row['fy']:.10g}",
                    f"{row['fz']:.10g}",
                    f"{row['mx']:.10g}",
                    f"{row['my']:.10g}",
                    f"{row['mz']:.10g}",
                ]
            )
        )

    return "\n".join(lines) + "\n"


def residuals_csv(case_dir: Path) -> str:
    """Un campione per riga, un campo per colonna.

    Campi diversi possono avere un numero diverso di campioni (turbolenza
    spenta a meta' run, restart): le righe mancanti restano vuote invece di
    essere riempite con l'ultimo valore, che sarebbe un dato inventato.
    """

    residuals = parse_residuals(case_dir)

    if not residuals:
        return "sample\n"

    fields = sorted(residuals)
    length = max(len(values) for values in residuals.values())

    lines = ["sample," + ",".join(fields)]
    for index in range(length):
        cells = [str(index)]
        for field in fields:
            values = residuals[field]
            cells.append(f"{values[index]:.10g}" if index < len(values) else "")
        lines.append(",".join(cells))

    return "\n".join(lines) + "\n"
