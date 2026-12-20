"""Pipeline della run solver (split di tasks.py)."""

import json
import time

from fsutil import write_text_atomic

# Modulo ops iniettato da tasks.py (bind_ops): evita l'import circolare.
_ops = None


def bind_ops(module) -> None:
    global _ops
    _ops = module


def _run_openfoam_case(self, case_id):
    job_id = self.request.id
    case_dir = _ops.CASE_ROOT / case_id

    if not case_dir.exists():
        raise FileNotFoundError(f"Caso non trovato: {case_id}")

    config = json.loads((case_dir / "config.json").read_text())

    mesh = config.get("mesh", {})
    run_settings = config.get("run", {})
    physics = config.get("physics", {})

    solver = physics.get("solver", "simpleFoam")
    if solver not in _ops.ALLOWED_SOLVERS:
        raise ValueError(f"Solver non consentito: {solver!r}")

    processors = int(mesh.get("processors", 1))
    if not (1 <= processors <= _ops.MAX_PROCESSORS):
        raise ValueError(f"processors fuori range (1-{_ops.MAX_PROCESSORS}): {processors}")

    mesh_report = _ops._generate_mesh(self, job_id, case_dir, config)

    if not mesh_report.get("mesh_valid", False):
        issues = "; ".join(mesh_report.get("quality_issues") or ["mesh non valida"])
        raise RuntimeError(f"Mesh non valida, simulazione non avviata: {issues}")

    if solver == "interFoam" and (case_dir / "system/setFieldsDict").is_file():
        _ops.run_step(self, job_id, case_dir, "setFields", ["setFields"])

    if processors > 1:
        _ops.run_step(self, job_id, case_dir, "decomposePar", ["decomposePar", "-force"])
        _ops.run_step(
            self,
            job_id,
            case_dir,
            solver,
            ["mpirun", "-np", str(processors), solver, "-parallel"],
        )
        _ops.run_step(self, job_id, case_dir, "reconstructPar", ["reconstructPar", "-latestTime"])
    else:
        _ops.run_step(self, job_id, case_dir, solver, [solver])

    vtk_args = ["foamToVTK"]
    if run_settings.get("vtk_all_times", False):
        vtk_args.append("-allTime")
    else:
        vtk_args.append("-latestTime")

    _ops.run_step(self, job_id, case_dir, "foamToVTK", vtk_args)

    post_dir = case_dir / "postProcessing"
    post_dir.mkdir(exist_ok=True)

    _ops.refresh_case_lock(job_id)
    residuals = _ops.parse_residuals(case_dir)
    write_text_atomic(post_dir / "residuals.json", json.dumps(residuals, indent=2))
    _ops.archive_run_results(case_dir, job_id, residuals)

    final_report = _ops.parse_check_mesh(case_dir)
    final_report["solver"] = solver
    final_report["processors"] = processors
    final_report["completed_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    final_report["mesh_valid"] = mesh_report.get("mesh_valid", True)
    final_report["final_residuals"] = {
        field: values[-1] for field, values in residuals.items() if values
    }

    write_text_atomic(post_dir / "report.json", json.dumps(final_report, indent=2))

    try:
        from thumbnails import render_thumbnails

        _ops.refresh_case_lock(job_id)
        final_report["thumbnails"] = render_thumbnails(case_dir)
        _ops.refresh_case_lock(job_id)
        write_text_atomic(post_dir / "report.json", json.dumps(final_report, indent=2))
    except Exception as exc:
        final_report["thumbnails_error"] = str(exc)
        write_text_atomic(post_dir / "report.json", json.dumps(final_report, indent=2))

    _ops.publish_event(_ops.redis_client(), case_id, {"type": "done", "status": "completed"})

    return {
        "status": "completed",
        "case_id": case_id,
        "solver": solver,
        "processors": processors,
    }
