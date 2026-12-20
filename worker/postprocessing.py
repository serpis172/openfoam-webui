"""Parsing di log e residui, archivio storico run (split di tasks.py)."""

import json
import re
from pathlib import Path

from fsutil import write_text_atomic

# Modulo ops iniettato da tasks.py (bind_ops): evita l'import circolare.
_ops = None


def bind_ops(module) -> None:
    global _ops
    _ops = module


_RESIDUAL_RE = re.compile(
    r"Solving for (?P<field>[A-Za-z0-9_]+), "
    r"Initial residual = (?P<initial>[0-9.eE+-]+), "
    r"Final residual = (?P<final>[0-9.eE+-]+), "
    r"No Iterations (?P<iterations>[0-9]+)"
)


def extract_residuals(text: str) -> dict[str, list[float]]:
    """Residui *iniziali* per campo, nell'ordine in cui compaiono nel log.

    Si traccia l'Initial residual (non il Final) perche' e' quello che
    OpenFOAM e la letteratura CFD usano per giudicare la convergenza: il
    Final dipende dalla tolleranza del solver lineare e resta quasi
    sempre sotto soglia anche quando la soluzione non converge.
    """
    out: dict[str, list[float]] = {}
    for m in _RESIDUAL_RE.finditer(text):
        out.setdefault(m.group("field"), []).append(float(m.group("initial")))
    return out


def read_log_tail(path: Path, max_bytes: int = 4 * 1024 * 1024) -> str:
    """Ultimi ``max_bytes`` byte di un log, come testo."""
    try:
        with path.open("rb") as fh:
            fh.seek(0, 2)
            size = fh.tell()
            start = max(0, size - max_bytes)
            fh.seek(start)
            data = fh.read()
    except OSError:
        return ""

    text = data.decode("utf-8", errors="ignore")
    if start > 0:
        newline = text.find("\n")
        text = text[newline + 1 :] if newline != -1 else ""
    return text


def archive_run_results(case_dir: Path, job_id: str, residuals: dict) -> None:
    """Archivia residui e forze della run per il confronto (Fase 4.2)."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", job_id or ""):
        return
    try:
        post = case_dir / "postProcessing"
        runs_dir = post / "runs"
        runs_dir.mkdir(parents=True, exist_ok=True)
        force_files = sorted((post / "forces").glob("*/forces.dat"))
        forces_text = force_files[-1].read_text(errors="ignore") if force_files else ""
        payload = {
            "job_id": job_id,
            "residuals": residuals,
            "forces_text": forces_text,
        }
        write_text_atomic(runs_dir / f"{job_id}.json", json.dumps(payload))
    except Exception:
        pass


def parse_residuals(case_dir: Path):
    """Residui iniziali per campo, uniti da tutti i log del caso."""
    residuals: dict[str, list[float]] = {}

    for log in sorted(case_dir.glob("log.*")):
        for field, values in extract_residuals(read_log_tail(log)).items():
            residuals.setdefault(field, []).extend(values)

    return residuals


def parse_check_mesh(case_dir: Path):
    log = case_dir / "log.checkMesh"

    if not log.exists():
        return {}

    text = log.read_text(errors="ignore")

    report = {}

    points = re.search(r"points:\s+(\d+)", text)
    if points:
        report["points"] = int(points.group(1))

    faces = re.search(r"faces:\s+(\d+)", text)
    if faces:
        report["faces"] = int(faces.group(1))

    cells = re.search(r"cells:\s+(\d+)", text)
    if cells:
        report["cells"] = int(cells.group(1))

    non_ortho = re.search(r"Mesh non-orthogonality Max:\s+([0-9.eE+-]+)", text)
    if non_ortho:
        report["max_non_orthogonality"] = float(non_ortho.group(1))

    skewness = re.search(r"Max skewness\s*[:=]\s+([0-9.eE+-]+)", text)
    if skewness:
        report["max_skewness"] = float(skewness.group(1))

    aspect_ratio = re.search(r"Max aspect ratio\s*[:=]\s+([0-9.eE+-]+)", text)
    if aspect_ratio:
        report["max_aspect_ratio"] = float(aspect_ratio.group(1))

    negative_count = re.search(
        r"(?:negative|zero)[- ]volume cells?\s*[:=]\s*(\d+)", text, re.IGNORECASE
    )
    if negative_count:
        report["n_inverted_cells"] = int(negative_count.group(1))
    elif re.search(r"(?:zero or )?negative cell volume", text, re.IGNORECASE):
        report["n_inverted_cells"] = 1

    failed = re.search(r"Failed\s+(\d+)\s+mesh checks", text)
    if failed:
        report["failed_checks"] = int(failed.group(1))
    report["mesh_ok"] = bool(re.search(r"Mesh OK\.", text))

    return report


class _LogTailer:
    """Legge solo le righe *nuove* di un log e le pubblica su Redis."""

    MAX_LINES_PER_EVENT = 200

    def __init__(self, path: Path):
        self.path = path
        self.offset = 0
        self.partial = ""

    def read_new_lines(self) -> list[str]:
        try:
            with self.path.open("r", encoding="utf-8", errors="ignore") as fh:
                fh.seek(self.offset)
                chunk = fh.read()
                self.offset = fh.tell()
        except FileNotFoundError:
            return []
        if not chunk:
            return []
        text = self.partial + chunk
        lines = text.split("\n")
        self.partial = lines.pop()
        return lines

    def flush(self, r, case_id: str, step_name: str) -> None:
        lines = self.read_new_lines()
        if not lines:
            return
        residuals = extract_residuals("\n".join(lines))
        if residuals:
            _ops.publish_event(
                r, case_id, {"type": "residuals", "step": step_name, "values": residuals}
            )
        for i in range(0, len(lines), self.MAX_LINES_PER_EVENT):
            _ops.publish_event(
                r,
                case_id,
                {
                    "type": "log",
                    "step": step_name,
                    "lines": lines[i : i + self.MAX_LINES_PER_EVENT],
                },
            )
