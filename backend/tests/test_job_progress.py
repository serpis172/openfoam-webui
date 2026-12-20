"""Stima avanzamento job: stati terminali, fasi mesh e Time del solver."""

import json

from app.job_progress import estimate_progress

STARTED = "2026-12-20T10:00:00+00:00"
NOW = 1797760810.0  # 10 secondi dopo STARTED


def test_terminal_and_queued_states():
    assert estimate_progress(None, "mesh", "SUCCESS", None, None) == 100
    assert estimate_progress(None, "run", "completed", None, None) == 100
    assert estimate_progress(None, "mesh", "FAILURE", None, None) == 0
    assert estimate_progress(None, "run", "cancelled", None, None) == 0
    assert estimate_progress(None, "mesh", "PENDING", None, None) == 0
    assert estimate_progress(None, "run", "queued", None, None) == 0


def test_mesh_step_uses_stage_and_elapsed_time():
    # a inizio fase snappyHexMesh la percentuale parte dal 20%
    assert estimate_progress(None, "mesh", "STARTED", "snappyHexMesh", STARTED, NOW) >= 20
    done = estimate_progress(None, "mesh", "STARTED", "snappyHexMesh", None, None)
    assert done == 20
    post = estimate_progress(None, "mesh", "postprocessing", None, STARTED, NOW)
    assert post == 97


def test_solver_progress_reads_time_from_log(tmp_path):
    (tmp_path / "config.json").write_text(
        json.dumps({"physics": {"solver": "simpleFoam", "end_time": 100}})
    )
    (tmp_path / "log.simpleFoam").write_text("Time = 10\nTime = 80\n")

    progress = estimate_progress(tmp_path, "run", "running", "simpleFoam", STARTED, NOW)

    # 15% (mesh e preparazione) + 75% * 80/100
    assert progress == 75


def test_run_without_log_falls_back_to_elapsed_time(tmp_path):
    assert estimate_progress(tmp_path, "run", "running", "simpleFoam", None, None) == 15
    later = estimate_progress(tmp_path, "run", "running", "simpleFoam", STARTED, NOW + 600)
    assert 15 < later <= 90
    assert estimate_progress(tmp_path, "run", "postprocessing", None, STARTED, NOW) == 98
