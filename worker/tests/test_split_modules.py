"""Test dei moduli nati dallo split di tasks.py (Fase E) e del runtime dei job.

Coprono il codice che prima viveva in tasks.py ed era gia' testato:
- postprocessing.py: coda dei log, residui, report checkMesh, archivio run
- tasks.py: run_step (successo, errore, annullamento, timeout), esiti run,
  lock, job di solo meshing, comando terminale.
Nessun OpenFOAM e nessun Redis reale: i confini sono monkeypatchati.
"""

import json
import os
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

os.environ.setdefault("CASE_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import fakeredis
import pytest
import tasks
from postprocessing import (
    _LogTailer,
    archive_run_results,
    parse_check_mesh,
    parse_residuals,
    read_log_tail,
)

# ---------------------------------------------------------------- postprocessing


def test_read_log_tail_handles_missing_empty_and_large_files(tmp_path):
    assert read_log_tail(tmp_path / "manca.log") == ""

    log = tmp_path / "log.x"
    log.write_text("prima riga\nseconda riga\nterza riga\n")
    assert read_log_tail(log, max_bytes=10_000) == "prima riga\nseconda riga\nterza riga\n"

    # taglia il file a meta' riga: la riga incompleta iniziale viene scartata
    tail = read_log_tail(log, max_bytes=12)
    assert not tail.startswith("riga\n")
    assert tail.endswith("terza riga\n")


def test_parse_residuals_merges_every_log_in_order(tmp_path):
    (tmp_path / "log.simpleFoam").write_text(
        "Solving for Ux, Initial residual = 0.5, Final residual = 0.1, No Iterations 1\n"
        "Solving for p, Initial residual = 0.4, Final residual = 0.1, No Iterations 1\n"
    )
    (tmp_path / "log.other").write_text(
        "Solving for Ux, Initial residual = 0.25, Final residual = 0.01, No Iterations 2\n"
    )
    (tmp_path / "note.txt").write_text(
        "Solving for Ux, Initial residual = 0.9, Final residual = 0, No Iterations 1\n"
    )

    assert parse_residuals(tmp_path) == {"Ux": [0.25, 0.5], "p": [0.4]}


def test_parse_check_mesh_extracts_all_metrics(tmp_path):
    (tmp_path / "log.checkMesh").write_text(
        "points: 100\nfaces: 200\ncells: 50\n"
        "Mesh non-orthogonality Max: 42.5 average: 10\n"
        "Max skewness = 1.7 OK.\n"
        "Max aspect ratio = 5.2 OK.\n"
        "Failed 2 mesh checks.\n"
        "Mesh OK.\n"
    )
    report = parse_check_mesh(tmp_path)
    assert report == {
        "points": 100,
        "faces": 200,
        "cells": 50,
        "max_non_orthogonality": 42.5,
        "max_skewness": 1.7,
        "max_aspect_ratio": 5.2,
        "failed_checks": 2,
        "mesh_ok": True,
    }


def test_parse_check_mesh_without_log_is_empty(tmp_path):
    assert parse_check_mesh(tmp_path) == {}


def test_archive_run_results_writes_latest_forces(tmp_path):
    post = tmp_path / "postProcessing"
    old = post / "forces" / "0"
    new = post / "forces" / "100"
    old.mkdir(parents=True)
    new.mkdir(parents=True)
    (old / "forces.dat").write_text("vecchie")
    (new / "forces.dat").write_text("nuove")

    archive_run_results(tmp_path, "job-1", {"p": [0.1]})

    saved = json.loads((post / "runs" / "job-1.json").read_text())
    assert saved == {"job_id": "job-1", "residuals": {"p": [0.1]}, "forces_text": "nuove"}
    # job id non valido: nessun file nuovo
    archive_run_results(tmp_path, "../x", {})
    assert [p.name for p in (post / "runs").iterdir()] == ["job-1.json"]


def test_archive_run_results_without_forces(tmp_path):
    archive_run_results(tmp_path, "job-2", {})
    saved = json.loads((tmp_path / "postProcessing/runs/job-2.json").read_text())
    assert saved["forces_text"] == ""


def test_log_tailer_flush_publishes_residuals_and_chunks(tmp_path, monkeypatch):
    events = []
    monkeypatch.setattr(
        tasks, "publish_event", lambda r, case_id, payload: events.append((case_id, payload))
    )

    log = tmp_path / "log.x"
    lines = ["Solving for p, Initial residual = 0.5, Final residual = 0.1, No Iterations 1"]
    lines += [f"riga {i}" for i in range(_LogTailer.MAX_LINES_PER_EVENT + 5)]
    log.write_text("\n".join(lines) + "\n")

    _LogTailer(log).flush(object(), "case1", "simpleFoam")

    types = [p["type"] for _, p in events]
    assert types[0] == "residuals"
    assert events[0][1]["values"] == {"p": [0.5]}
    logs = [p for _, p in events if p["type"] == "log"]
    assert len(logs) == 2
    assert len(logs[0]["lines"]) == _LogTailer.MAX_LINES_PER_EVENT
    assert logs[1]["lines"] == [f"riga {i}" for i in range(199, 205)]


def test_log_tailer_missing_file_returns_nothing(tmp_path):
    tailer = _LogTailer(tmp_path / "manca")
    assert tailer.read_new_lines() == []


# ---------------------------------------------------------------- esiti e lock


def test_record_run_outcome_handles_missing_and_malformed_meta(tmp_path):
    tasks.record_run_outcome(tmp_path, "job-1", "completed")  # nessun case.json: niente errori

    (tmp_path / "case.json").write_text("[]")
    tasks.record_run_outcome(tmp_path, "job-1", "completed")

    (tmp_path / "case.json").write_text(json.dumps({"runs": "rotto"}))
    tasks.record_run_outcome(tmp_path, "job-1", "completed")

    (tmp_path / "case.json").write_text(json.dumps({"runs": [{"job_id": "altro"}]}))
    tasks.record_run_outcome(tmp_path, "job-1", "completed")
    assert json.loads((tmp_path / "case.json").read_text())["runs"] == [{"job_id": "altro"}]

    (tmp_path / "case.json").write_text("{rotto")
    tasks.record_run_outcome(tmp_path, "job-1", "completed")  # eccezione inghiottita

    tasks.record_run_outcome(tmp_path, "../x", "completed")  # job id rifiutato


def test_record_run_outcome_completed_clears_error(tmp_path):
    meta = {
        "id": "abcdef12",
        "runs": [{"job_id": "job-1", "status": "running", "error": "vecchio"}],
    }
    (tmp_path / "case.json").write_text(json.dumps(meta))
    tasks.record_run_outcome(tmp_path, "job-1", "completed", "ignorato")
    entry = json.loads((tmp_path / "case.json").read_text())["runs"][0]
    assert entry["status"] == "completed"
    assert entry["error"] is None
    assert entry["finished_at"].endswith("Z")


def test_job_was_cancelled_reads_redis_and_swallows_errors(monkeypatch):
    assert tasks._job_was_cancelled(None) is False
    fake = fakeredis.FakeRedis()
    fake.set("cancelled:job-1", "1")
    monkeypatch.setattr(tasks, "redis_client", lambda: fake)
    assert tasks._job_was_cancelled("job-1") is True
    assert tasks._job_was_cancelled("job-2") is False

    def boom():
        raise RuntimeError("redis giu'")

    monkeypatch.setattr(tasks, "redis_client", boom)
    assert tasks._job_was_cancelled("job-1") is False


def test_run_locked_releases_lock_and_deadlines(monkeypatch):
    from case_lock import is_locked

    fake = fakeredis.FakeRedis()
    monkeypatch.setattr(tasks, "redis_client", lambda: fake)

    class FakeTask:
        class request:
            id = "job-lock"

    tasks.JOB_DEADLINES["job-lock"] = time.time() + 10
    assert tasks._run_locked(FakeTask(), "case123456", lambda: 42) == 42
    assert not is_locked(fake, "case123456")
    assert "job-lock" not in tasks.JOB_DEADLINES
    assert "job-lock" not in tasks.ACTIVE_LOCKS


def test_run_with_outcome_persists_failure_and_refusal(tmp_path, monkeypatch):
    case_dir = tmp_path / "abcdef12"
    case_dir.mkdir()
    meta = {"id": "abcdef12", "runs": [{"job_id": "job-err", "status": "running"}]}
    (case_dir / "case.json").write_text(json.dumps(meta))
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fakeredis.FakeRedis())

    class FakeTask:
        class request:
            id = "job-err"

    def fail():
        raise RuntimeError("esploso")

    with pytest.raises(RuntimeError, match="esploso"):
        tasks._run_with_outcome(FakeTask(), "abcdef12", fail)
    entry = json.loads((case_dir / "case.json").read_text())["runs"][0]
    assert entry["status"] == "failed"
    assert entry["error"] == "esploso"


# ---------------------------------------------------------------- run_step


class FakeProc:
    def __init__(self, rc=0, wait_forever=False):
        self.pid = 424242
        self.rc = rc
        self.wait_forever = wait_forever
        self.calls = 0

    def wait(self, timeout=None):
        self.calls += 1
        if self.wait_forever:
            raise subprocess.TimeoutExpired("cmd", timeout)
        return self.rc


class FakeTask:
    class request:
        id = "job-step"

    def __init__(self):
        self.states = []

    def update_state(self, **kwargs):
        self.states.append(kwargs)


@pytest.fixture
def step_env(tmp_path, monkeypatch):
    fake = fakeredis.FakeRedis()
    monkeypatch.setattr(tasks, "redis_client", lambda: fake)
    monkeypatch.setattr(tasks, "foam_command", lambda args: list(args))
    monkeypatch.setattr(tasks, "_step_deadline", lambda *a, **k: (time.time() + 60, 60))
    events = []
    monkeypatch.setattr(tasks, "publish_event", lambda r, c, p: events.append(p))
    case_dir = tmp_path / "abcdef12"
    case_dir.mkdir()
    tasks.JOB_DEADLINES.pop("job-step", None)
    return {"case_dir": case_dir, "redis": fake, "events": events}


def test_run_step_success_writes_log_and_events(step_env, monkeypatch):
    monkeypatch.setattr(tasks.subprocess, "Popen", lambda *a, **k: FakeProc(rc=0))
    task = FakeTask()

    tasks.run_step(task, "job-step", step_env["case_dir"], "blockMesh", ["blockMesh"])

    log = (step_env["case_dir"] / "log.blockMesh").read_text()
    assert log.startswith("$ blockMesh")
    assert task.states[0]["state"] == "RUNNING"
    step_events = [e["state"] for e in step_env["events"] if e["type"] == "step"]
    assert step_events == ["started", "done"]
    tasks.JOB_DEADLINES.pop("job-step", None)


def test_run_step_failure_includes_log_tail(step_env, monkeypatch):
    monkeypatch.setattr(tasks.subprocess, "Popen", lambda *a, **k: FakeProc(rc=3))

    with pytest.raises(RuntimeError, match="Step blockMesh fallito con codice 3"):
        tasks.run_step(FakeTask(), "job-step", step_env["case_dir"], "blockMesh", ["blockMesh"])
    assert step_env["events"][-1]["state"] == "failed"
    tasks.JOB_DEADLINES.pop("job-step", None)


def test_run_step_command_not_found_is_explained(step_env, monkeypatch):
    def missing(*a, **k):
        raise FileNotFoundError("No such file")

    monkeypatch.setattr(tasks.subprocess, "Popen", missing)

    with pytest.raises(RuntimeError, match="comando non disponibile nell'immagine del worker"):
        tasks.run_step(
            FakeTask(), "job-step", step_env["case_dir"], "cartesianMesh", ["cartesianMesh"]
        )
    tasks.JOB_DEADLINES.pop("job-step", None)


def test_run_step_cancel_sets_marker_and_stops(step_env, monkeypatch):
    step_env["redis"].set("cancel:job-step", "1")
    monkeypatch.setattr(tasks.subprocess, "Popen", lambda *a, **k: FakeProc(wait_forever=True))

    with pytest.raises(RuntimeError, match="Job annullato durante blockMesh"):
        tasks.run_step(FakeTask(), "job-step", step_env["case_dir"], "blockMesh", ["blockMesh"])
    assert step_env["redis"].get("cancelled:job-step") == b"1"
    tasks.JOB_DEADLINES.pop("job-step", None)


def test_run_step_timeout_stops_and_explains(step_env, monkeypatch):
    monkeypatch.setattr(tasks, "_step_deadline", lambda *a, **k: (time.time() - 1, 7))
    monkeypatch.setattr(tasks.subprocess, "Popen", lambda *a, **k: FakeProc(wait_forever=True))

    with pytest.raises(RuntimeError, match="Timeout durante blockMesh"):
        tasks.run_step(FakeTask(), "job-step", step_env["case_dir"], "blockMesh", ["blockMesh"])
    tasks.JOB_DEADLINES.pop("job-step", None)


def test_run_step_extends_active_lock(step_env, monkeypatch):
    extended = []
    tasks.ACTIVE_LOCKS["job-step"] = type("L", (), {"extend": lambda self: extended.append(1)})()
    monkeypatch.setattr(tasks.subprocess, "Popen", lambda *a, **k: FakeProc(rc=0))
    try:
        tasks.run_step(FakeTask(), "job-step", step_env["case_dir"], "blockMesh", ["blockMesh"])
    finally:
        tasks.ACTIVE_LOCKS.pop("job-step", None)
        tasks.JOB_DEADLINES.pop("job-step", None)
    assert extended


def test_kill_process_group_handles_vanished_and_stubborn_processes(monkeypatch):
    class Gone:
        pid = 1

    monkeypatch.setattr(os, "getpgid", lambda pid: (_ for _ in ()).throw(ProcessLookupError()))
    tasks.kill_process_group(Gone())  # nessuna eccezione

    killed = []
    waits = iter([subprocess.TimeoutExpired("cmd", 5), 0])

    class Stubborn:
        pid = 2

        def wait(self, timeout=None):
            result = next(waits)
            if isinstance(result, Exception):
                raise result
            return result

    monkeypatch.setattr(os, "getpgid", lambda pid: 99)
    monkeypatch.setattr(os, "killpg", lambda pgid, sig: killed.append(sig))
    tasks.kill_process_group(Stubborn(), grace_seconds=0.01)
    assert killed == [signal.SIGTERM, signal.SIGKILL]

    class Error(Exception):
        pass

    monkeypatch.setattr(os, "killpg", lambda pgid, sig: (_ for _ in ()).throw(Error("permesso")))
    tasks.kill_process_group(Stubborn())


# ---------------------------------------------------------------- task Celery


def test_generate_mesh_only_task_reports_missing_case_and_range(tmp_path, monkeypatch):
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fakeredis.FakeRedis())

    # .run propaga le eccezioni: .apply le cattura nel risultato Celery
    with pytest.raises(FileNotFoundError, match="Caso non trovato"):
        tasks.generate_mesh_only.run("abcdef12")

    case_dir = tmp_path / "abcdef12"
    case_dir.mkdir()
    (case_dir / "config.json").write_text(json.dumps({"mesh": {"processors": 999}}))
    with pytest.raises(ValueError, match="processors fuori range"):
        tasks.generate_mesh_only.run("abcdef12")

    (case_dir / "config.json").write_text(json.dumps({"mesh": {"processors": 2}}))
    monkeypatch.setattr(tasks, "_generate_mesh", lambda self, job_id, case, config: {"cells": 42})
    result = tasks.generate_mesh_only.apply(args=["abcdef12"], task_id="job-mesh2")
    assert result.get() == {
        "status": "mesh_completed",
        "case_id": "abcdef12",
        "mesh_report": {"cells": 42},
    }


def test_run_terminal_command_task_reports_missing_case(tmp_path, monkeypatch):
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    with pytest.raises(FileNotFoundError, match="Caso non trovato"):
        tasks.run_terminal_command.run("abcdef12", "ls")


# ---------------------------------------------------------------- logging e cleanup


def test_json_log_formatter_includes_extra_fields_and_exception():
    import logging

    formatter = tasks.JsonLogFormatter()
    try:
        raise ValueError("boom")
    except ValueError:
        exc_info = sys.exc_info()
    record = logging.LogRecord("worker", logging.INFO, __file__, 1, "ciao %s", ("mondo",), exc_info)
    record.case_id = "abcdef12"
    record.job_id = "job-1"
    record.step = "blockMesh"
    payload = json.loads(formatter.format(record))
    assert payload["message"] == "ciao mondo"
    assert payload["case_id"] == "abcdef12"
    assert payload["job_id"] == "job-1"
    assert payload["step"] == "blockMesh"
    assert "ValueError: boom" in payload["exception"]


def test_configure_logging_supports_json_and_text():
    import logging

    root = logging.getLogger()
    try:
        tasks.configure_logging("json")
        assert isinstance(root.handlers[0].formatter, tasks.JsonLogFormatter)
        tasks.configure_logging("text")
        assert not isinstance(root.handlers[0].formatter, tasks.JsonLogFormatter)
        tasks.configure_logging("TEXT")
    finally:
        tasks.configure_logging()


def _old_case(root: Path, name: str, stamp: str, meta: dict | None = None) -> Path:
    case_dir = root / name
    case_dir.mkdir(parents=True)
    data = {"id": name, "updated_at": stamp} if meta is None else meta
    (case_dir / "case.json").write_text(json.dumps(data))
    return case_dir


def test_cleanup_old_cases_removes_only_expired_unlocked_cases(tmp_path, monkeypatch):
    from datetime import datetime, timezone

    now = datetime(2026, 12, 19, tzinfo=timezone.utc)
    old = _old_case(tmp_path, "oldcase1", "2026-10-01T00:00:00Z")
    recent = _old_case(tmp_path, "recentcase1", "2026-12-18T00:00:00Z")
    naive = _old_case(tmp_path, "naivecase1", "2026-10-01T00:00:00")
    created = _old_case(
        tmp_path, "createdcase1", None, {"id": "createdcase1", "created_at": "2026-10-01T00:00:00Z"}
    )
    locked = _old_case(tmp_path, "lockedcase1", "2026-10-01T00:00:00Z")
    no_date = _old_case(tmp_path, "nodatecase1", None, {"id": "nodatecase1"})
    broken = tmp_path / "brokencase1"
    broken.mkdir()
    (broken / "case.json").write_text("{rotto")
    (tmp_path / "file.txt").write_text("non e' una cartella")

    fake = fakeredis.FakeRedis()
    fake.set("lock:case:lockedcase1", "token")
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fake)

    removed = tasks.cleanup_old_cases(now=now, ttl_days=30)

    assert removed == 3
    assert not old.exists()
    assert not naive.exists()
    assert not created.exists()
    for keep in (recent, locked, no_date, broken, tmp_path / "file.txt"):
        assert keep.exists()


def test_cleanup_old_cases_skips_when_disabled_missing_or_redis_down(tmp_path, monkeypatch):
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path / "manca")
    assert tasks.cleanup_old_cases(ttl_days=30) == 0

    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    _old_case(tmp_path, "oldcase1", "2020-01-01T00:00:00Z")
    assert tasks.cleanup_old_cases(ttl_days=0) == 0
    assert tasks.cleanup_old_cases(ttl_days=-1) == 0

    def redis_down():
        raise RuntimeError("redis giu'")

    monkeypatch.setattr(tasks, "redis_client", redis_down)
    assert tasks.cleanup_old_cases(ttl_days=30) == 0
    assert (tmp_path / "oldcase1").exists()


def test_cleanup_old_cases_logs_removal_errors(tmp_path, monkeypatch):
    from datetime import datetime, timezone

    _old_case(tmp_path, "oldcase1", "2020-01-01T00:00:00Z")
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fakeredis.FakeRedis())
    monkeypatch.setattr(
        tasks.shutil, "rmtree", lambda path: (_ for _ in ()).throw(OSError("permesso"))
    )

    assert (
        tasks.cleanup_old_cases(now=datetime(2026, 12, 19, tzinfo=timezone.utc), ttl_days=30) == 0
    )
    assert (tmp_path / "oldcase1").exists()


def test_cleanup_old_cases_task_returns_count(monkeypatch):
    monkeypatch.setattr(tasks, "cleanup_old_cases", lambda: 3)
    assert tasks.cleanup_old_cases_task.apply().get() == {"removed": 3}


def test_kill_process_group_returns_after_graceful_wait(monkeypatch):
    killed = []

    class Calm:
        pid = 3

        def wait(self, timeout=None):
            return 0

    monkeypatch.setattr(os, "getpgid", lambda pid: 99)
    monkeypatch.setattr(os, "killpg", lambda pgid, sig: killed.append(sig))
    tasks.kill_process_group(Calm(), grace_seconds=1)
    assert killed == [signal.SIGTERM]


def test_run_step_polls_while_process_runs_and_flushes_logs(step_env, monkeypatch):
    class SlowProc(FakeProc):
        def wait(self, timeout=None):
            self.calls += 1
            if self.calls == 1:
                raise subprocess.TimeoutExpired("cmd", timeout)
            return 0

    monkeypatch.setattr(tasks.subprocess, "Popen", lambda *a, **k: SlowProc())
    monkeypatch.setattr(tasks, "EVENT_LOG_BATCH_SECONDS", 0.0)

    tasks.run_step(FakeTask(), "job-step", step_env["case_dir"], "blockMesh", ["blockMesh"])

    assert step_env["events"][-1]["state"] == "done"
    tasks.JOB_DEADLINES.pop("job-step", None)
