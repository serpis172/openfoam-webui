"""Orchestrazione dei job (tasks.py) senza OpenFOAM.

I passi esterni (run_step, parsing, miniature) sono sostituiti: qui si
verifica l'ordine dei passi e cosa finisce nei report, non il solver.
"""

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import fakeredis
import pytest
import tasks


def _case(tmp_path, processors=1, solver="simpleFoam", mesh_type="blockMesh"):
    case = tmp_path / "abcdef12"
    case.mkdir()
    (case / "config.json").write_text(
        json.dumps(
            {
                "physics": {"solver": solver},
                "mesh": {"processors": processors, "mesh_type": mesh_type},
                "run": {"vtk_all_times": False},
            }
        )
    )
    return case


@pytest.fixture
def worker_env(tmp_path, monkeypatch):
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fakeredis.FakeRedis())
    monkeypatch.setattr(
        tasks,
        "_generate_mesh",
        lambda *a, **k: {
            "mesh_valid": True,
            "cells": 100,
            "quality_issues": [],
            "quality_warnings": [],
        },
    )
    monkeypatch.setattr(tasks, "parse_residuals", lambda case_dir: {"p": [0.5, 0.01]})
    monkeypatch.setattr(tasks, "parse_check_mesh", lambda case_dir: {"cells": 100, "mesh_ok": True})
    return tmp_path


def test_single_core_run_order_and_reports(worker_env, monkeypatch):
    _case(worker_env, processors=1)
    steps = []
    monkeypatch.setattr(tasks, "run_step", lambda t, j, c, name, args: steps.append((name, args)))
    monkeypatch.setattr("thumbnails.render_thumbnails", lambda case_dir: ["thumb_p.png"])

    result = tasks.run_openfoam_case.run("abcdef12")

    assert [name for name, _ in steps] == ["simpleFoam", "foamToVTK"]
    assert steps[-1][1] == ["foamToVTK", "-latestTime"]
    assert result == {
        "status": "completed",
        "case_id": "abcdef12",
        "solver": "simpleFoam",
        "processors": 1,
    }

    post = worker_env / "abcdef12" / "postProcessing"
    assert json.loads((post / "residuals.json").read_text()) == {"p": [0.5, 0.01]}
    report = json.loads((post / "report.json").read_text())
    assert report["solver"] == "simpleFoam"
    assert report["mesh_valid"] is True
    assert report["final_residuals"] == {"p": 0.01}
    assert report["thumbnails"] == ["thumb_p.png"]


def test_parallel_run_decomposes_mpiruns_and_reconstructs(worker_env, monkeypatch):
    _case(worker_env, processors=4)
    steps = []
    monkeypatch.setattr(tasks, "run_step", lambda t, j, c, name, args: steps.append((name, args)))
    monkeypatch.setattr("thumbnails.render_thumbnails", lambda case_dir: [])

    tasks.run_openfoam_case.run("abcdef12")

    names = [name for name, _ in steps]
    assert names == ["decomposePar", "simpleFoam", "reconstructPar", "foamToVTK"]
    solver_args = dict(steps)["simpleFoam"]
    assert solver_args == ["mpirun", "-np", "4", "simpleFoam", "-parallel"]


def test_vtk_all_times_switches_the_flag(worker_env, monkeypatch):
    case = _case(worker_env)
    cfg = json.loads((case / "config.json").read_text())
    cfg["run"]["vtk_all_times"] = True
    (case / "config.json").write_text(json.dumps(cfg))

    steps = []
    monkeypatch.setattr(tasks, "run_step", lambda t, j, c, name, args: steps.append((name, args)))
    monkeypatch.setattr("thumbnails.render_thumbnails", lambda case_dir: [])

    tasks.run_openfoam_case.run("abcdef12")

    assert dict(steps)["foamToVTK"] == ["foamToVTK", "-allTime"]


def test_thumbnail_failure_does_not_fail_the_run(worker_env, monkeypatch):
    _case(worker_env)
    monkeypatch.setattr(tasks, "run_step", lambda *a, **k: None)

    def boom(case_dir):
        raise RuntimeError("serve un display")

    monkeypatch.setattr("thumbnails.render_thumbnails", boom)

    result = tasks.run_openfoam_case.run("abcdef12")

    assert result["status"] == "completed"
    report = json.loads((worker_env / "abcdef12/postProcessing/report.json").read_text())
    assert "serve un display" in report["thumbnails_error"]


def test_unknown_solver_is_rejected_before_any_step(worker_env, monkeypatch):
    _case(worker_env, solver="rm -rf /")
    called = []
    monkeypatch.setattr(tasks, "run_step", lambda *a, **k: called.append(a))

    with pytest.raises(ValueError, match="Solver non consentito"):
        tasks.run_openfoam_case.run("abcdef12")
    assert called == []


def test_processors_out_of_range_is_rejected(worker_env, monkeypatch):
    _case(worker_env, processors=999)
    called = []
    monkeypatch.setattr(tasks, "run_step", lambda *a, **k: called.append(a))

    with pytest.raises(ValueError, match="processors fuori range"):
        tasks.run_openfoam_case.run("abcdef12")
    assert called == []


def test_invalid_mesh_stops_before_the_solver(tmp_path, monkeypatch):
    _case(tmp_path)
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fakeredis.FakeRedis())
    monkeypatch.setattr(
        tasks,
        "_generate_mesh",
        lambda *a, **k: {
            "mesh_valid": False,
            "quality_issues": ["Mesh has zero cells"],
        },
    )
    called = []
    monkeypatch.setattr(tasks, "run_step", lambda *a, **k: called.append(a))

    with pytest.raises(RuntimeError, match="Mesh non valida"):
        tasks.run_openfoam_case.run("abcdef12")
    assert called == []


def test_generate_mesh_writes_report_and_skips_vtk_on_bad_quality(tmp_path, monkeypatch):
    case = _case(tmp_path)
    monkeypatch.setattr(tasks, "clean_case", lambda case_dir: None)
    monkeypatch.setattr(tasks, "check_mesh_inputs", lambda *a, **k: None)
    steps = []
    monkeypatch.setattr(tasks, "run_step", lambda t, j, c, name, args: steps.append(name))
    monkeypatch.setattr(tasks, "parse_check_mesh", lambda case_dir: {"cells": 0})
    monkeypatch.setattr(
        "mesh_validation.validate_mesh_quality",
        lambda report, case_id: {
            "is_valid": False,
            "issues": ["Mesh has zero cells"],
            "warnings": [],
        },
    )

    report = tasks._generate_mesh_locked(
        None, "job-x", case, json.loads((case / "config.json").read_text())
    )

    assert steps == ["blockMesh", "checkMesh"]
    assert report["mesh_valid"] is False
    assert report["quality_issues"] == ["Mesh has zero cells"]
    assert json.loads((case / "postProcessing/mesh_report.json").read_text())["mesh_valid"] is False


def test_generate_mesh_runs_snappy_and_foamtovtk(tmp_path, monkeypatch):
    case = _case(tmp_path, mesh_type="snappyHexMesh")
    monkeypatch.setattr(tasks, "clean_case", lambda case_dir: None)
    monkeypatch.setattr(tasks, "check_mesh_inputs", lambda *a, **k: None)
    steps = []
    monkeypatch.setattr(tasks, "run_step", lambda t, j, c, name, args: steps.append(name))
    monkeypatch.setattr(tasks, "parse_check_mesh", lambda case_dir: {"cells": 10})
    monkeypatch.setattr(
        "mesh_validation.validate_mesh_quality",
        lambda report, case_id: {
            "is_valid": True,
            "issues": [],
            "warnings": [],
        },
    )
    monkeypatch.setattr("thumbnails.find_internal_meshes", lambda case_dir: [])

    tasks._generate_mesh_locked(None, "job-x", case, json.loads((case / "config.json").read_text()))

    assert steps == ["blockMesh", "snappyHexMesh", "checkMesh", "foamToVTK"]


def test_generate_mesh_records_preview_errors_without_failing(tmp_path, monkeypatch):
    case = _case(tmp_path)
    monkeypatch.setattr(tasks, "clean_case", lambda case_dir: None)
    monkeypatch.setattr(tasks, "check_mesh_inputs", lambda *a, **k: None)
    monkeypatch.setattr(tasks, "run_step", lambda *a, **k: None)
    monkeypatch.setattr(tasks, "parse_check_mesh", lambda case_dir: {"cells": 10})
    monkeypatch.setattr(
        "mesh_validation.validate_mesh_quality",
        lambda report, case_id: {
            "is_valid": True,
            "issues": [],
            "warnings": [],
        },
    )
    monkeypatch.setattr(
        "thumbnails.find_internal_meshes", lambda case_dir: [case / "VTK/1/internal.vtu"]
    )

    def boom(*a, **k):
        raise ValueError("formato non supportato")

    monkeypatch.setattr("mesh_export.export_mesh_preview", boom)

    report = tasks._generate_mesh_locked(
        None, "job-x", case, json.loads((case / "config.json").read_text())
    )

    assert "formato non supportato" in report["preview_error"]


def test_generate_mesh_reports_file_lock_as_readable_error(tmp_path, monkeypatch):
    from file_locking import FileLockError

    case = _case(tmp_path)

    class Busy:
        def __enter__(self):
            raise FileLockError("mesh già in generazione")

        def __exit__(self, *exc):
            return False

    monkeypatch.setattr("file_locking.mesh_generation_lock", lambda *a, **k: Busy())

    with pytest.raises(RuntimeError, match="mesh già in generazione"):
        tasks._generate_mesh(None, "job-x", case, {})


def test_missing_case_directory_is_reported(tmp_path, monkeypatch):
    monkeypatch.setattr(tasks, "CASE_ROOT", tmp_path)
    monkeypatch.setattr(tasks, "redis_client", lambda: fakeredis.FakeRedis())

    with pytest.raises(FileNotFoundError, match="Caso non trovato"):
        tasks.run_openfoam_case.run("abcdef12")
