"""Pipeline di meshing: check input, clean_case, generate mesh (split di tasks.py)."""

import json
import re
import shutil
import time
from pathlib import Path

from fsutil import write_text_atomic

# Modulo ops iniettato da tasks.py (bind_ops): evita l'import circolare.
_ops = None


def bind_ops(module) -> None:
    global _ops
    _ops = module


STALE_POST_FILES = ("residuals.json", "report.json", "mesh_report.json", "mesh_preview.glb")
_TIME_DIR = re.compile(r"^[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?$")


def clean_case(case_dir: Path):
    """Rimuove i risultati di una run precedente, NON le condizioni iniziali."""
    patterns = [
        "processor*",
        "log.*",
        "constant/polyMesh",
        "VTK",
    ]

    for pattern in patterns:
        for p in case_dir.glob(pattern):
            if p.is_file():
                p.unlink()
            elif p.is_dir():
                shutil.rmtree(p)

    for p in case_dir.iterdir():
        if p.is_dir() and _TIME_DIR.match(p.name) and float(p.name) != 0.0:
            shutil.rmtree(p)

    post = case_dir / "postProcessing"
    for name in STALE_POST_FILES:
        (post / name).unlink(missing_ok=True)
    for thumb in post.glob("thumb_*.png") if post.is_dir() else []:
        thumb.unlink(missing_ok=True)


def check_mesh_inputs(case_dir: Path, mesh: dict, mesh_type: str) -> None:
    """Controlla PRIMA di lanciare OpenFOAM che i file necessari esistano."""
    if mesh_type not in ("blockMesh", "snappyHexMesh", "cfMesh"):
        raise RuntimeError(
            f"mesh_type non supportato: {mesh_type!r} (valori ammessi: "
            "blockMesh, snappyHexMesh, cfMesh)"
        )

    if mesh_type == "blockMesh":
        if not (case_dir / "system/blockMeshDict").is_file():
            raise RuntimeError(
                "system/blockMeshDict mancante: salva di nuovo la configurazione "
                "del caso per rigenerare i file OpenFOAM."
            )
        return

    stl_file = mesh.get("stl_file") or ""
    if not stl_file:
        raise RuntimeError(
            f"mesh_type {mesh_type} ma nessun file STL selezionato "
            "(mesh.stl_file vuoto): carica una geometria e selezionala."
        )

    stl_path = case_dir / "constant/triSurface" / Path(stl_file).name
    if not stl_path.is_file():
        raise RuntimeError(
            f"File STL {Path(stl_file).name!r} non trovato in "
            "constant/triSurface: caricalo di nuovo."
        )

    dict_name = "meshDict" if mesh_type == "cfMesh" else "snappyHexMeshDict"
    if not (case_dir / f"system/{dict_name}").is_file():
        raise RuntimeError(
            f"system/{dict_name} mancante: salva di nuovo la "
            "configurazione del caso per rigenerarlo."
        )

    if mesh_type == "cfMesh" and mesh.get("cfmesh_domain") == "external":
        domain_stl = case_dir / "constant/triSurface" / f"{Path(stl_file).stem}_domain.stl"
        if not domain_stl.is_file():
            raise RuntimeError(
                f"Dominio cfMesh {domain_stl.name!r} mancante: salva di nuovo la "
                "configurazione del caso (il dominio esterno viene rigenerato "
                "dal STL della geometria)."
            )


def _generate_mesh(self, job_id: str, case_dir: Path, config: dict) -> dict:
    """Meshing + checkMesh + preview WebGL (serve a run e job \"solo mesh\")."""
    from file_locking import FileLockError, mesh_generation_lock

    try:
        with mesh_generation_lock(case_dir, case_id=case_dir.name):
            return _generate_mesh_locked(self, job_id, case_dir, config)
    except FileLockError as exc:
        raise RuntimeError(str(exc)) from exc


def _generate_mesh_locked(self, job_id: str, case_dir: Path, config: dict) -> dict:
    mesh = config.get("mesh", {})
    run_settings = config.get("run", {})

    mesh_type = mesh.get("mesh_type", "blockMesh")
    _ops.check_mesh_inputs(case_dir, mesh, mesh_type)

    if run_settings.get("clean_start", True):
        _ops.clean_case(case_dir)

    if mesh_type == "cfMesh":
        _ops.run_step(self, job_id, case_dir, "cartesianMesh", ["cartesianMesh"])

        if mesh.get("cfmesh_domain") == "external":
            _ops.run_step(self, job_id, case_dir, "changeDictionary", ["changeDictionary"])
    else:
        _ops.run_step(self, job_id, case_dir, "blockMesh", ["blockMesh"])

    if mesh_type == "snappyHexMesh":
        _ops.run_step(self, job_id, case_dir, "snappyHexMesh", ["snappyHexMesh", "-overwrite"])

    _ops.run_step(self, job_id, case_dir, "checkMesh", ["checkMesh"])

    mesh_report = _ops.parse_check_mesh(case_dir)
    mesh_report["mesh_type"] = mesh_type
    mesh_report["generated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    from mesh_validation import validate_mesh_quality

    quality = validate_mesh_quality(mesh_report, case_dir.name)
    mesh_report["mesh_valid"] = quality["is_valid"]
    mesh_report["quality_issues"] = quality["issues"]
    mesh_report["quality_warnings"] = quality["warnings"]

    post_dir = case_dir / "postProcessing"
    post_dir.mkdir(exist_ok=True)
    write_text_atomic(post_dir / "mesh_report.json", json.dumps(mesh_report, indent=2))

    if not quality["is_valid"]:
        return mesh_report

    _ops.refresh_case_lock(job_id)
    _ops.run_step(self, job_id, case_dir, "foamToVTK", ["foamToVTK", "-latestTime"])

    try:
        from mesh_export import DegenerateMeshError, export_mesh_preview
        from thumbnails import find_internal_meshes

        vtk_files = find_internal_meshes(case_dir)
        if vtk_files:
            try:
                _ops.refresh_case_lock(job_id)
                preview_stats = export_mesh_preview(vtk_files[-1], post_dir / "mesh_preview.glb")
                _ops.refresh_case_lock(job_id)
                mesh_report["preview"] = preview_stats
            except DegenerateMeshError as exc:
                mesh_report["mesh_valid"] = False
                mesh_report["quality_issues"] = (
                    list(mesh_report.get("quality_issues", [])) + exc.issues
                )
        write_text_atomic(post_dir / "mesh_report.json", json.dumps(mesh_report, indent=2))
    except Exception as exc:
        mesh_report["preview_error"] = str(exc)
        write_text_atomic(post_dir / "mesh_report.json", json.dumps(mesh_report, indent=2))

    _ops.publish_event(
        _ops.redis_client(),
        case_dir.name,
        {"type": "mesh", "mesh_valid": mesh_report.get("mesh_valid", False)},
    )
    return mesh_report
