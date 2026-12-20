"""Test delle funzioni pure/di controllo di tasks.py (nessun OpenFOAM,
nessun Redis reale: i punti di contatto con l'esterno sono monkeypatchati)."""

import json
import os
import sys
import tempfile
import time
from pathlib import Path

os.environ.setdefault("CASE_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest
import tasks


def test_clean_case_keeps_initial_conditions(tmp_path):
    (tmp_path / "0").mkdir()
    (tmp_path / "0/U").write_text("initial U")
    (tmp_path / "system").mkdir()
    (tmp_path / "system/controlDict").write_text("x")

    tasks.clean_case(tmp_path)

    assert (tmp_path / "0/U").read_text() == "initial U"
    assert (tmp_path / "system/controlDict").exists()


def test_clean_case_removes_previous_results(tmp_path):
    (tmp_path / "0").mkdir()
    for name in ("100", "200.5", "1e-05", "processor0", "VTK"):
        (tmp_path / name).mkdir()
    (tmp_path / "constant/polyMesh").mkdir(parents=True)
    (tmp_path / "constant/transportProperties").write_text("nu 1e-5;")
    (tmp_path / "log.blockMesh").write_text("old")

    tasks.clean_case(tmp_path)

    remaining = {p.name for p in tmp_path.iterdir()}
    assert remaining == {"0", "constant"}
    assert (tmp_path / "constant/transportProperties").exists()
    assert not (tmp_path / "constant/polyMesh").exists()


def test_clean_case_does_not_touch_non_time_dirs_starting_with_digit(tmp_path):
    (tmp_path / "3d-notes").mkdir()
    tasks.clean_case(tmp_path)
    assert (tmp_path / "3d-notes").exists()


def _case_with_dicts(tmp_path, snappy=False, stl=False):
    (tmp_path / "system").mkdir()
    (tmp_path / "system/blockMeshDict").write_text("x")
    if snappy:
        (tmp_path / "system/snappyHexMeshDict").write_text("x")
    if stl:
        (tmp_path / "constant/triSurface").mkdir(parents=True)
        (tmp_path / "constant/triSurface/car.stl").write_text("solid car\nendsolid car\n")
    return tmp_path


def test_inputs_ok_blockmesh(tmp_path):
    tasks.check_mesh_inputs(_case_with_dicts(tmp_path), {}, "blockMesh")


def test_inputs_reject_unknown_mesh_type(tmp_path):
    with pytest.raises(RuntimeError, match="mesh_type non supportato"):
        tasks.check_mesh_inputs(_case_with_dicts(tmp_path), {}, "foamyMesh")


def test_inputs_cfmesh_needs_surface_and_meshdict(tmp_path):
    case = _case_with_dicts(tmp_path, stl=True)
    with pytest.raises(RuntimeError, match="meshDict mancante"):
        tasks.check_mesh_inputs(case, {"stl_file": "car.stl"}, "cfMesh")

    (case / "system/meshDict").write_text("x")
    tasks.check_mesh_inputs(case, {"stl_file": "car.stl"}, "cfMesh")


def test_inputs_missing_blockmeshdict(tmp_path):
    with pytest.raises(RuntimeError, match="blockMeshDict mancante"):
        tasks.check_mesh_inputs(tmp_path, {}, "blockMesh")


def test_inputs_snappy_without_stl_setting(tmp_path):
    with pytest.raises(RuntimeError, match="nessun file STL"):
        tasks.check_mesh_inputs(
            _case_with_dicts(tmp_path, snappy=True), {"stl_file": ""}, "snappyHexMesh"
        )


def test_inputs_snappy_stl_not_uploaded(tmp_path):
    with pytest.raises(RuntimeError, match="non trovato in constant/triSurface"):
        tasks.check_mesh_inputs(
            _case_with_dicts(tmp_path, snappy=True), {"stl_file": "car.stl"}, "snappyHexMesh"
        )


def test_inputs_snappy_missing_dict(tmp_path):
    with pytest.raises(RuntimeError, match="snappyHexMeshDict mancante"):
        tasks.check_mesh_inputs(
            _case_with_dicts(tmp_path, stl=True), {"stl_file": "car.stl"}, "snappyHexMesh"
        )


def test_inputs_snappy_ok_with_path_in_setting(tmp_path):
    case = _case_with_dicts(tmp_path, snappy=True, stl=True)
    tasks.check_mesh_inputs(case, {"stl_file": "constant/triSurface/car.stl"}, "snappyHexMesh")


def test_bashrc_uses_configured_path(tmp_path, monkeypatch):
    rc = tmp_path / "bashrc"
    rc.write_text("")
    monkeypatch.setattr(tasks, "OPENFOAM_BASHRC", str(rc))
    assert tasks.find_openfoam_bashrc() == rc


def test_bashrc_missing_gives_actionable_error(tmp_path, monkeypatch):
    monkeypatch.setattr(tasks, "OPENFOAM_BASHRC", str(tmp_path / "nope/bashrc"))
    monkeypatch.setattr(Path, "glob", lambda self, pattern: iter(()))
    with pytest.raises(RuntimeError, match="OPENFOAM_BASHRC"):
        tasks.find_openfoam_bashrc()


def test_foam_command_clears_positional_args_before_sourcing_bashrc(tmp_path, monkeypatch):
    """Un bashrc che riceve "$@" (come etc/bashrc) non deve ricevere il
    proprio percorso: altrimenti si richiama in ricorsione fino a SIGSEGV."""
    import subprocess

    args_file = tmp_path / "source_args"
    bashrc = tmp_path / "bashrc"
    bashrc.write_text('printf "%s" "$#" > "$SOURCE_ARGS_FILE"\nexport FAKE_FOAM=1\n')
    monkeypatch.setattr(tasks, "find_openfoam_bashrc", lambda: bashrc)
    env = {**os.environ, "SOURCE_ARGS_FILE": str(args_file)}
    proc = subprocess.run(
        tasks.foam_command(["bash", "-c", 'test "$FAKE_FOAM" = 1 && echo ok']),
        capture_output=True,
        text=True,
        env=env,
        timeout=30,
    )
    assert proc.returncode == 0, proc.stderr
    assert "ok" in proc.stdout
    assert args_file.read_text() == "0"


def test_run_stops_on_invalid_mesh(tmp_path, monkeypatch):
    import fakeredis

    case_dir = tmp_path / "abcdef12"
    case_dir.mkdir()
    (case_dir / "config.json").write_text(
        json.dumps(
            {
                "physics": {"solver": "simpleFoam"},
                "mesh": {"processors": 1},
            }
        )
    )
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fakeredis.FakeRedis())
    monkeypatch.setattr(
        tasks,
        "_generate_mesh",
        lambda *a, **k: {"mesh_valid": False, "quality_issues": ["Mesh has zero cells"]},
    )
    solver_calls = []
    monkeypatch.setattr(tasks, "run_step", lambda *a, **k: solver_calls.append(a))

    with pytest.raises(RuntimeError, match="simulazione non avviata.*zero cells"):
        tasks.run_openfoam_case.run("abcdef12")

    assert solver_calls == []


# ---- ROADMAP 1.4 / 2.2: lock, residui, eventi live ----------------------


def test_extract_residuals_uses_initial_not_final():
    text = (
        "Solving for Ux, Initial residual = 0.5, Final residual = 0.01, No Iterations 3\n"
        "Solving for p, Initial residual = 0.9, Final residual = 0.05, No Iterations 20\n"
        "Solving for Ux, Initial residual = 0.25, Final residual = 0.005, No Iterations 2\n"
    )
    assert tasks.extract_residuals(text) == {"Ux": [0.5, 0.25], "p": [0.9]}


def test_log_tailer_buffers_partial_lines(tmp_path):
    log = tmp_path / "log.simpleFoam"
    log.write_text("Solving for Ux, Initial residual = 0.5, Final residual = 0.01, No Itera")
    tailer = tasks._LogTailer(log)
    assert tailer.read_new_lines() == []  # riga incompleta: non va pubblicata/parsata

    with log.open("a") as fh:
        fh.write("tions 3\nprossima riga\n")
    lines = tailer.read_new_lines()
    assert lines[0].endswith("No Iterations 3")
    assert tasks.extract_residuals("\n".join(lines)) == {"Ux": [0.5]}


def test_log_tailer_publishes_only_new_content(tmp_path):
    import fakeredis

    r = fakeredis.FakeRedis()
    pubsub = r.pubsub()
    pubsub.subscribe("case:abc123:events")
    pubsub.get_message(timeout=0.1)  # conferma sottoscrizione

    log = tmp_path / "log.x"
    log.write_text("uno\ndue\n")
    tailer = tasks._LogTailer(log)
    tailer.flush(r, "abc123", "x")
    tailer.flush(r, "abc123", "x")  # niente di nuovo: nessun secondo evento

    messages = []
    while m := pubsub.get_message(timeout=0.1):
        messages.append(json.loads(m["data"]))
    assert messages == [{"type": "log", "step": "x", "lines": ["uno", "due"]}]


def test_clean_case_removes_stale_postprocessing(tmp_path):
    post = tmp_path / "postProcessing"
    post.mkdir()
    for name in ("residuals.json", "report.json", "mesh_report.json", "thumb_p.png", "keep.csv"):
        (post / name).write_text("x")
    tasks.clean_case(tmp_path)
    assert {p.name for p in post.iterdir()} == {"keep.csv"}


def test_parse_check_mesh_detects_negative_volume_cells(tmp_path):
    (tmp_path / "log.checkMesh").write_text(
        "    points:           1000\n    faces:            3000\n    cells:            500\n"
        " ***Zero or negative cell volume detected.  Minimum negative volume: -1e-9, "
        "Number of negative-volume cells: 7\n"
        "Failed 1 mesh checks.\n"
    )
    report = tasks.parse_check_mesh(tmp_path)
    assert report["cells"] == 500
    assert report["n_inverted_cells"] == 7
    assert report["failed_checks"] == 1
    assert report["mesh_ok"] is False


def test_parse_check_mesh_flags_negative_volume_without_count(tmp_path):
    (tmp_path / "log.checkMesh").write_text(
        "    cells: 10\n***Zero or negative cell volume detected\n"
    )
    assert tasks.parse_check_mesh(tmp_path)["n_inverted_cells"] == 1


def test_parse_check_mesh_ok(tmp_path):
    (tmp_path / "log.checkMesh").write_text("    cells: 10\nMesh OK.\n")
    report = tasks.parse_check_mesh(tmp_path)
    assert report["mesh_ok"] is True
    assert "n_inverted_cells" not in report


def test_task_rejects_malicious_case_id():
    with pytest.raises(ValueError, match="case_id non valido"):
        tasks._validate_case_id("../../etc")


def test_busy_case_fails_fast_without_touching_files(tmp_path, monkeypatch):
    import fakeredis
    from case_lock import CaseLock

    fake = fakeredis.FakeRedis()
    monkeypatch.setattr(tasks, "redis_client", lambda: fake)
    CaseLock(fake, "case123456").acquire()  # un altro job tiene il caso

    class FakeTask:
        class request:
            id = "job-1"

    called = []
    with pytest.raises(RuntimeError, match="già in corso"):
        tasks._run_locked(FakeTask(), "case123456", lambda: called.append(1))
    assert called == []


def test_refresh_case_lock_extends_the_active_job_lock(monkeypatch):
    """Le fasi senza subprocess (miniature, export GLB, parsing dei log)
    possono superare il TTL di 120 s: senza rinnovo il caso sembrerebbe
    libero mentre il job sta ancora lavorando."""
    import fakeredis
    from case_lock import CaseLock

    fake = fakeredis.FakeRedis()
    lock = CaseLock(fake, "case123456", ttl=120)
    lock.acquire()
    fake.expire(lock.key, 5)  # TTL quasi scaduto
    tasks.ACTIVE_LOCKS["job-9"] = lock

    try:
        tasks.refresh_case_lock("job-9")
        assert fake.ttl(lock.key) > 100
    finally:
        tasks.ACTIVE_LOCKS.pop("job-9", None)


def test_step_timeout_is_per_step_and_solver_uses_job_budget():
    """Prima ogni step poteva durare quanto JOB_TIMEOUT_SECONDS (24 h): un
    blockMesh appeso teneva macchina e lock del caso per un giorno intero."""
    assert tasks.step_timeout("blockMesh") == tasks.STEP_TIMEOUT_SECONDS["blockMesh"]
    assert tasks.STEP_TIMEOUT_SECONDS["blockMesh"] < tasks.JOB_TIMEOUT_SECONDS
    # il solver non ha un limite proprio: quello e' il budget del job
    assert tasks.step_timeout("simpleFoam") == tasks.JOB_TIMEOUT_SECONDS


def test_step_deadline_is_capped_by_remaining_job_budget(monkeypatch):
    monkeypatch.setitem(tasks.JOB_DEADLINES, "job-1", time.time() + 30)
    _, limit = tasks._step_deadline("job-1", "snappyHexMesh")
    assert limit <= 30 < tasks.STEP_TIMEOUT_SECONDS["snappyHexMesh"]


def test_step_deadline_grows_the_job_deadline_on_first_step(monkeypatch):
    monkeypatch.delitem(tasks.JOB_DEADLINES, "job-nuovo", raising=False)
    before = time.time()
    assert tasks.job_deadline("job-nuovo") >= before + tasks.JOB_TIMEOUT_SECONDS - 1
    # il secondo step eredita la stessa scadenza, non ne aggiunge una nuova
    assert tasks.job_deadline("job-nuovo") == tasks.JOB_DEADLINES["job-nuovo"]
    tasks.JOB_DEADLINES.pop("job-nuovo", None)


def test_run_step_refuses_when_job_budget_is_exhausted(tmp_path, monkeypatch):
    class FakeTask:
        def update_state(self, **kwargs):
            raise AssertionError("nessuno step deve partire col budget esaurito")

    case_dir = tmp_path / "abcdef12"
    case_dir.mkdir()
    monkeypatch.setitem(tasks.JOB_DEADLINES, "job-dead", time.time() - 1)

    with pytest.raises(RuntimeError, match="Budget di esecuzione del job esaurito"):
        tasks.run_step(FakeTask(), "job-dead", case_dir, "blockMesh", ["blockMesh"])


def test_terminal_command_refuses_busy_case_without_running(tmp_path, monkeypatch):
    import fakeredis
    from case_lock import CaseLock

    fake = fakeredis.FakeRedis()
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fake)
    (tmp_path / "abcdef12").mkdir()
    CaseLock(fake, "abcdef12").acquire()  # un job di mesh tiene il caso

    ran = []
    monkeypatch.setattr(tasks, "run_step", lambda *a, **k: ran.append(a))

    with pytest.raises(RuntimeError, match="già in corso"):
        tasks.run_terminal_command.run("abcdef12", "ls")
    assert ran == []


def test_terminal_command_holds_case_lock_while_running(tmp_path, monkeypatch):
    """Il lock va preso, non solo controllato con is_locked(): fra il
    controllo e l'avvio del processo un altro job poteva acquistarlo (TOCTOU)
    e i due avrebbero lavorato sulla stessa cartella."""
    import fakeredis
    from case_lock import is_locked

    fake = fakeredis.FakeRedis()
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fake)
    (tmp_path / "abcdef12").mkdir()

    seen = []
    monkeypatch.setattr(tasks, "run_step", lambda *a, **k: seen.append(is_locked(fake, "abcdef12")))

    tasks.run_terminal_command.run("abcdef12", "ls")

    assert seen == [True]  # lock tenuto per tutta l'esecuzione
    assert not is_locked(fake, "abcdef12")  # e rilasciato alla fine


def test_terminal_command_rejects_unknown_command(tmp_path, monkeypatch):
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    (tmp_path / "abcdef12").mkdir()
    with pytest.raises(ValueError, match="Comando non consentito"):
        tasks.run_terminal_command.run("abcdef12", "rm")


def test_worker_celery_config_matches_backend_contract():
    conf = tasks.celery.conf
    assert conf.task_serializer == "json"
    assert list(conf.accept_content) == ["json"]
    assert conf.task_acks_late is True
    assert conf.worker_prefetch_multiplier == 1
    assert conf.task_track_started is True
    assert conf.task_time_limit == tasks.JOB_TIMEOUT_SECONDS + 600
    assert conf.task_soft_time_limit == tasks.JOB_TIMEOUT_SECONDS
    assert conf.result_expires == tasks.RESULT_EXPIRES_SECONDS


def _case_with_history(tmp_path, job_id="job-abc", solver="simpleFoam"):
    case_dir = tmp_path / "abcdef12"
    case_dir.mkdir()
    (case_dir / "config.json").write_text(
        json.dumps(
            {
                "physics": {"solver": solver},
                "mesh": {"processors": 1},
                "run": {"vtk_all_times": False},
            }
        )
    )
    (case_dir / "case.json").write_text(
        json.dumps(
            {
                "id": "abcdef12",
                "runs": [{"job_id": job_id, "kind": "run", "processors": 1}],
            }
        )
    )
    return case_dir


def test_run_persists_completed_outcome(tmp_path, monkeypatch):
    import fakeredis

    case_dir = _case_with_history(tmp_path)
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fakeredis.FakeRedis())
    monkeypatch.setattr(tasks, "_generate_mesh", lambda *a, **k: {"mesh_valid": True})
    monkeypatch.setattr(tasks, "run_step", lambda *a, **k: None)
    monkeypatch.setattr(tasks, "parse_residuals", lambda case_dir: {"p": [1e-2]})
    monkeypatch.setattr(tasks, "parse_check_mesh", lambda case_dir: {"cells": 10, "mesh_ok": True})
    monkeypatch.setattr("thumbnails.render_thumbnails", lambda case_dir: [])

    tasks.run_openfoam_case.apply(args=["abcdef12"], task_id="job-abc")

    entry = json.loads((case_dir / "case.json").read_text())["runs"][0]
    assert entry["status"] == "completed"
    assert entry["finished_at"].endswith("Z")
    assert entry["error"] is None


def test_run_persists_failed_outcome(tmp_path, monkeypatch):
    import fakeredis

    case_dir = _case_with_history(tmp_path, job_id="job-fail", solver="rm -rf /")
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fakeredis.FakeRedis())

    tasks.run_openfoam_case.apply(args=["abcdef12"], task_id="job-fail")

    entry = json.loads((case_dir / "case.json").read_text())["runs"][0]
    assert entry["status"] == "failed"
    assert "Solver non consentito" in entry["error"]


def test_run_persists_cancelled_outcome(tmp_path, monkeypatch):
    import fakeredis

    case_dir = _case_with_history(tmp_path, job_id="job-cancel", solver="rm -rf /")
    fake = fakeredis.FakeRedis()
    fake.set("cancelled:job-cancel", "1")
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fake)

    tasks.run_openfoam_case.apply(args=["abcdef12"], task_id="job-cancel")

    entry = json.loads((case_dir / "case.json").read_text())["runs"][0]
    assert entry["status"] == "cancelled"
    assert entry["error"]
