"""Stima indicativa dell'avanzamento di un job (barra di caricamento UI).

La percentuale non e' un dato esatto di OpenFOAM: per la mesh si basa sullo
step corrente e sul tempo trascorso, per il solver sul valore ``Time = ...``
letto dalla coda del log rispetto a ``end_time`` della configurazione. Serve
a dare una barra e un tempo rimasto plausibili, non una garanzia.
"""

from __future__ import annotations

import json
import math
import re
from datetime import datetime, timezone
from pathlib import Path

from app.logs import read_tail_text

_TIME_RE = re.compile(r"^\s*Time = ([0-9.eE+-]+)\s*$", re.MULTILINE)

# (inizio %, fine %, durata tipica stimata in secondi)
MESH_STAGES = {
    "blockMesh": (5.0, 30.0, 10.0),
    "cartesianMesh": (5.0, 45.0, 25.0),
    "snappyHexMesh": (20.0, 75.0, 60.0),
    "changeDictionary": (45.0, 50.0, 3.0),
    "checkMesh": (75.0, 90.0, 8.0),
    "foamToVTK": (90.0, 96.0, 12.0),
}
_RUN_MESH_SCALE = 0.15  # durante una run la mesh occupa circa il primo 15%


def _clamp(value: float) -> int:
    return int(max(0, min(100, round(value))))


def _elapsed_seconds(started_at: str | None, now: float | None) -> float | None:
    if not started_at:
        return None
    try:
        parsed = datetime.fromisoformat(str(started_at).replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    current = now if now is not None else datetime.now(timezone.utc).timestamp()
    return max(0.0, current - parsed.timestamp())


def _creep(elapsed: float | None, start: float, end: float, estimated: float) -> float:
    """Avanza dentro una fascia senza mai superarla (0.92 del tratto)."""
    if elapsed is None:
        fraction = 0.0
    else:
        fraction = min(0.92, 1.0 - math.exp(-max(0.0, elapsed) / max(estimated, 0.1)))
    return start + (end - start) * fraction


def _config(case_dir: Path) -> dict:
    try:
        raw = json.loads((case_dir / "config.json").read_text())
        return raw if isinstance(raw, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def _solver_name(case_dir: Path) -> str:
    physics = _config(case_dir).get("physics") or {}
    solver = physics.get("solver")
    return str(solver) if solver else "simpleFoam"


def _solver_ratio(case_dir: Path, solver: str) -> float | None:
    """Rapporto Time/end_time dal log del solver, se disponibile."""
    log = case_dir / f"log.{solver}"
    if not log.is_file():
        return None
    text = read_tail_text(log, max_bytes=1024 * 1024)
    matches = _TIME_RE.findall(text)
    if not matches:
        return None
    try:
        latest = float(matches[-1])
        end_time = float((_config(case_dir).get("physics") or {}).get("end_time") or 0.0)
    except (TypeError, ValueError):
        return None
    if end_time <= 0:
        return None
    return max(0.0, min(1.0, latest / end_time))


def estimate_progress(
    case_dir: Path,
    kind: str,
    status: str,
    step: str | None,
    started_at: str | None,
    now: float | None = None,
) -> int:
    """Percentuale indicativa (0-100) per una run in corso o conclusa."""
    state = (status or "").lower()
    if state in ("success", "completed"):
        return 100
    if state in ("failure", "failed", "revoked", "cancelled"):
        return 0
    if state in ("pending", "queued", ""):
        return 0

    elapsed = _elapsed_seconds(started_at, now)

    if state == "preparing":
        return _clamp(_creep(elapsed, 0.0, 5.0, 4.0))

    if kind == "mesh":
        if step in MESH_STAGES:
            start, end, estimated = MESH_STAGES[step]
            return _clamp(_creep(elapsed, start, end, estimated))
        if state == "postprocessing":
            return 97
        if state == "meshing":
            return _clamp(_creep(elapsed, 2.0, 6.0, 3.0))
        return 3

    # Run completa (mesh iniziale + solver + post-processing).
    if step in MESH_STAGES:
        start, end, estimated = MESH_STAGES[step]
        return _clamp(_creep(elapsed, start * _RUN_MESH_SCALE, end * _RUN_MESH_SCALE, estimated))
    if step in ("setFields", "changeDictionary", "decomposePar"):
        return 14
    if step == "reconstructPar":
        return 92
    if step == "foamToVTK":
        return 95
    if state == "postprocessing":
        return 98
    if state == "meshing":
        return 10

    if step and step not in ("checkMesh", "blockMesh", "cartesianMesh", "snappyHexMesh"):
        ratio = _solver_ratio(case_dir, step)
    else:
        ratio = _solver_ratio(case_dir, _solver_name(case_dir))
    if ratio is not None:
        return _clamp(15.0 + 75.0 * ratio)
    return _clamp(_creep(elapsed, 15.0, 90.0, 120.0))
