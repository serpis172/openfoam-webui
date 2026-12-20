"""Forze, confronto run, report e mesh-report di un caso."""

import json
import logging

from fastapi import APIRouter, Query
from fastapi.responses import PlainTextResponse, Response

from app.case_series import AXIS_INDEX, force_coefficients, forces_csv, residuals_csv
from app.errors import ApiError
from app.fsutil import read_json_or_500

from .state import case_dir_or_404

router = APIRouter(tags=["jobs"])


def _load_config(case_dir) -> dict:
    config_file = case_dir / "config.json"
    if not config_file.is_file():
        return {}
    try:
        data = json.loads(config_file.read_text())
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def _geometry_reference(case_dir, config: dict) -> tuple[float, float]:
    """Area frontale e corda (lunghezza caratteristica) dallo STL del caso."""
    from app.geometry_analysis import FlowInputs, analyze_stl

    mesh = config.get("mesh") or {}
    name = str(mesh.get("stl_file") or "").strip()
    tri_dir = case_dir / "constant/triSurface"
    candidates = []
    if name:
        candidates.append(tri_dir / name)
    if tri_dir.is_dir():
        candidates.extend(sorted(tri_dir.glob("*.stl")))
    for path in candidates:
        if not path.is_file():
            continue
        try:
            result = analyze_stl(path, FlowInputs(1.0, 1.5e-5, 1.0))
        except Exception:
            continue
        metrics = result.get("metrics") or {}
        area = float(metrics.get("frontal_area") or 0.0)
        chord = float(metrics.get("characteristic_length") or 0.0)
        return (area if area > 0 else 1.0, chord if chord > 0 else 1.0)
    return 1.0, 1.0


def _force_references(case_dir, config: dict) -> dict:
    """Riferimenti forze: velocità e densità dalla configurazione, area e corda dalla geometria."""
    physics = config.get("physics") or {}
    vector = physics.get("velocity") or [0.0, 0.0, 0.0]
    try:
        velocity = sum(float(c) * float(c) for c in vector[:3]) ** 0.5 or 1.0
    except (TypeError, ValueError):
        velocity = 1.0
    fobs = config.get("function_objects") or []
    forces_fo = next((fo for fo in fobs if isinstance(fo, dict) and fo.get("type") == "forces"), {})
    origin = forces_fo.get("origin") or [0.0, 0.0, 0.0]
    rho = float(forces_fo.get("rho") or physics.get("rho") or 1.225)
    area, chord = _geometry_reference(case_dir, config)
    return {
        "velocity": velocity,
        "rho": rho,
        "area": area,
        "chord": chord,
        "origin": origin,
    }


@router.get("/case/{case_id}/export/{kind}.csv")
def case_export(case_id: str, kind: str):
    """Serie temporali in CSV: `kind` = `forces` oppure `residuals`."""
    case_dir = case_dir_or_404(case_id)

    builders = {
        "forces": forces_csv,
        "residuals": residuals_csv,
    }

    builder = builders.get(kind)
    if builder is None:
        raise ApiError(
            404,
            "export.not_found",
            f"Esportazione {kind!r} non disponibile (ammesse: {', '.join(sorted(builders))})",
        )

    return PlainTextResponse(
        builder(case_dir),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{case_id}-{kind}.csv"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/case/{case_id}/forces")
def case_forces(
    case_id: str,
    velocity: float | None = None,
    area: float | None = None,
    rho: float | None = None,
    chord: float | None = None,
    drag_axis: str = "x",
    lift_axis: str = "z",
    moment_axis: str = "y",
):
    """Cd/Cl/Cm nel tempo, centro di pressione e controllo di bilanciamento.

    Senza parametri espliciti: velocità e densità dalla configurazione del
    caso, area frontale e corda (lunghezza caratteristica) dallo STL del caso,
    con fallback 1.0 se la geometria non è disponibile."""
    case_dir = case_dir_or_404(case_id)

    for axis in (drag_axis, lift_axis, moment_axis):
        if axis not in AXIS_INDEX:
            raise ApiError(
                422,
                "forces.invalid_axis",
                f"Asse non valido: {axis!r} (ammessi: x, y, z)",
            )

    config = _load_config(case_dir)
    defaults = _force_references(case_dir, config)
    if velocity is None:
        velocity = defaults["velocity"]
    if area is None:
        area = defaults["area"]
    if rho is None:
        rho = defaults["rho"]
    if chord is None:
        chord = defaults["chord"]

    if area <= 0 or chord <= 0:
        raise ApiError(
            422, "forces.invalid_reference", "area e chord devono essere maggiori di zero"
        )

    origin = defaults["origin"]
    result = force_coefficients(
        case_dir,
        velocity=float(velocity),
        area=float(area),
        rho=float(rho),
        chord=float(chord),
        origin=(float(origin[0]), float(origin[1]), float(origin[2])),
        drag_axis=drag_axis,
        lift_axis=lift_axis,
        moment_axis=moment_axis,
    )

    return {"case_id": case_id, **result}


@router.get("/case/{case_id}/report")
def case_report(case_id: str):
    case_dir = case_dir_or_404(case_id)
    report_file = case_dir / "postProcessing/report.json"

    if not report_file.exists():
        return {"case_id": case_id, "report": None}

    try:
        report = json.loads(report_file.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        logging.exception("report.json non leggibile: %s", exc)
        return {"case_id": case_id, "report": None, "error": "report.json non leggibile"}

    return {"case_id": case_id, "report": report}


@router.get("/case/{case_id}/compare")
def compare_runs(case_id: str, run_a: str = Query(...), run_b: str = Query(...)):
    """Confronto tra due run archiviate: residui e forze di ciascuna."""
    from app.case_series import parse_forces_text

    case_dir = case_dir_or_404(case_id)
    meta_file = case_dir / "case.json"
    meta = read_json_or_500(meta_file, "case.json") if meta_file.exists() else {}
    known = {entry.get("job_id"): entry for entry in meta.get("runs", [])}

    def load(job_id: str, label: str) -> dict:
        entry = known.get(job_id)
        if entry is None:
            raise ApiError(404, "run.not_found", f"Run {label} non trovata in questo caso")
        path = case_dir / "postProcessing" / "runs" / f"{job_id}.json"
        if not path.is_file():
            raise ApiError(
                404,
                "run.archive_missing",
                f"Risultati archiviati per la run {label} non disponibili (run precedente all'aggiornamento o non ancora conclusa)",
            )
        try:
            data = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError) as exc:
            raise ApiError(
                500, "run.archive_unreadable", f"Archivio run {label} non leggibile: {exc}"
            )
        residuals = data.get("residuals") if isinstance(data.get("residuals"), dict) else {}
        forces = parse_forces_text(data.get("forces_text", "") or "")
        return {
            "job_id": job_id,
            "kind": entry.get("kind", "run"),
            "dispatched_at": entry.get("dispatched_at"),
            "residuals": residuals,
            "forces": forces,
        }

    return {
        "case_id": case_id,
        "run_a": load(run_a, "A"),
        "run_b": load(run_b, "B"),
    }


@router.get("/case/{case_id}/report/export")
def export_case_report(case_id: str):
    """Report PDF del caso: mesh, boundary condition, residui e Cd/Cl/Cm."""
    from app.report_pdf import build_case_report_pdf
    from app.residuals import parse_latest_residuals

    case_dir = case_dir_or_404(case_id)

    meta_file = case_dir / "case.json"
    meta = read_json_or_500(meta_file, "case.json") if meta_file.exists() else {"id": case_id}
    config = _load_config(case_dir)

    def read_optional(name: str):
        path = case_dir / "postProcessing" / name
        if not path.is_file():
            return None
        try:
            data = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError):
            return None
        return data if isinstance(data, dict) else None

    refs = _force_references(case_dir, config)
    origin = refs["origin"]
    try:
        forces = force_coefficients(
            case_dir,
            velocity=refs["velocity"],
            area=refs["area"],
            rho=refs["rho"],
            chord=refs["chord"],
            origin=(float(origin[0]), float(origin[1]), float(origin[2])),
        )
    except Exception:
        forces = None

    try:
        residuals = parse_latest_residuals(case_dir)
    except Exception:
        residuals = None

    pdf = build_case_report_pdf(
        case_id=case_id,
        meta=meta,
        config=config,
        mesh_report=read_optional("mesh_report.json"),
        run_report=read_optional("report.json"),
        forces=forces,
        residuals=residuals,
    )
    return Response(
        pdf,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{case_id}-report.pdf"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/case/{case_id}/mesh-report")
def case_mesh_report(case_id: str):
    """Stats della mesh scritte subito dopo il meshing."""
    case_dir = case_dir_or_404(case_id)
    report_file = case_dir / "postProcessing/mesh_report.json"

    if not report_file.exists():
        return {"case_id": case_id, "mesh_report": None}

    try:
        mesh_report = json.loads(report_file.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        logging.exception("mesh_report.json non leggibile: %s", exc)
        return {"case_id": case_id, "mesh_report": None, "error": "mesh_report.json non leggibile"}

    return {"case_id": case_id, "mesh_report": mesh_report}
