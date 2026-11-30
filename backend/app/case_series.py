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

    series: list[dict] = []
    for line in path.read_text(errors="ignore").splitlines():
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
