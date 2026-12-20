"""Parità backend/worker: fsutil e costanti non devono divergere (Fase A2)."""

import ast
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _function_ast(path: Path, name: str) -> str:
    tree = ast.parse(path.read_text())
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name == name:
            return ast.dump(node, include_attributes=False)
    raise AssertionError(f"{name} mancante in {path}")


def test_fsutil_functions_match_backend():
    for func in ("write_text_atomic", "case_json_lock"):
        assert _function_ast(ROOT / "backend/app/fsutil.py", func) == _function_ast(
            ROOT / "worker/fsutil.py", func
        )


def test_constants_match_backend():
    spec = importlib.util.spec_from_file_location(
        "backend_constants", ROOT / "backend/app/constants.py"
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    import constants

    assert mod.ALLOWED_SOLVERS == constants.ALLOWED_SOLVERS
    assert mod.TERMINAL_COMMANDS == constants.TERMINAL_COMMANDS
    assert mod.TERMINAL_ARGV == constants.TERMINAL_ARGV


def _requirements(path: Path) -> dict[str, str]:
    pins: dict[str, str] = {}
    for raw in path.read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or line.startswith("-"):
            continue
        for op in ("==", ">=", "<="):
            if op in line:
                name = line.split(op, 1)[0].strip()
                pins[name] = line
                break
    return pins


def test_lock_files_pin_all_direct_requirements():
    for side in ("backend", "worker"):
        reqs = _requirements(ROOT / side / "requirements.txt")
        lock = _requirements(ROOT / side / "requirements.lock")
        for name, spec in reqs.items():
            assert name in lock, f"{name} manca in {side}/requirements.lock"
            if "==" in spec:
                assert lock[name] == spec, f"{name}: lock {lock[name]!r} != {spec!r}"
            else:
                assert "==" in lock[name], f"{name} non fissato nel lock"
    assert _requirements(ROOT / "backend/requirements.lock")["numpy"] == "numpy==2.5.5"
    assert _requirements(ROOT / "worker/requirements.lock")["numpy"] == "numpy==2.5.5"


def test_shared_requirements_are_aligned_between_backend_and_worker():
    backend = _requirements(ROOT / "backend/requirements.txt")
    worker = _requirements(ROOT / "worker/requirements.txt")
    for name in ("celery[redis]", "redis", "pyvista", "vtk", "trimesh", "numpy"):
        assert name in backend, f"{name} manca in backend/requirements.txt"
        assert name in worker, f"{name} manca in worker/requirements.txt"
        assert backend[name] == worker[name], (
            f"{name}: backend {backend[name]!r} != worker {worker[name]!r}"
        )


def test_cleanup_task_registered_in_beat():
    import tasks

    schedule = tasks.celery.conf.beat_schedule or {}
    assert any(v.get("task") == "tasks.cleanup_old_cases" for v in schedule.values())


def test_log_json_formatter_has_case_and_job():
    import json
    import logging

    import tasks

    fmt = tasks.JsonLogFormatter()
    rec = logging.LogRecord("worker", logging.INFO, __file__, 1, "ciao", (), None)
    rec.case_id = "c1"
    rec.job_id = "j1"
    entry = json.loads(fmt.format(rec))
    assert entry["case_id"] == "c1" and entry["job_id"] == "j1"
