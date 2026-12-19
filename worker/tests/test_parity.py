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
