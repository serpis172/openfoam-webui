from fastapi import APIRouter, Query
from fastapi.responses import Response

from app import results_service as rs
from app.config import settings
from app.errors import ApiError
from app.security import safe_join, validate_case_id

router = APIRouter(tags=["results"])
BINARY = "application/octet-stream"


def _case(case_id: str):
    validate_case_id(case_id)
    case_dir = safe_join(settings.cases_root, case_id)
    if not case_dir.is_dir():
        raise ApiError(404, "case.not_found", "Caso non trovato")
    return case_dir


def _mesh(case_id: str, time: int | None):
    try:
        return rs.load_mesh(_case(case_id), time)
    except rs.ResultsError as exc:
        raise ApiError(404, "results.not_found", str(exc))


def _bin(build):
    try:
        return Response(build(), media_type=BINARY, headers={"Cache-Control": "no-store"})
    except rs.ResultsError as exc:
        raise ApiError(422, "results.invalid", str(exc))


@router.get("/{case_id}/times")
def times(case_id: str):
    return {"case_id": case_id, "times": rs.list_times(_case(case_id))}


@router.get("/{case_id}/fields")
def fields(case_id: str, time: int | None = Query(None, ge=0)):
    mesh, entry = _mesh(case_id, time)
    return {
        "case_id": case_id,
        "time": entry,
        "bounds": list(mesh.bounds),
        "n_cells": int(mesh.n_cells),
        "fields": rs.field_info(mesh),
    }


@router.get("/{case_id}/surface")
def surface(case_id: str, time: int | None = Query(None, ge=0)):
    mesh, _ = _mesh(case_id, time)
    return _bin(lambda: rs.encode(rs.surface_of(mesh)))


@router.get("/{case_id}/slice")
def slice_(
    case_id: str,
    normal: str = "y",
    position: float = Query(0.5, ge=0, le=1),
    time: int | None = Query(None, ge=0),
):
    mesh, _ = _mesh(case_id, time)
    return _bin(lambda: rs.encode(rs.slice_of(mesh, normal, position)))


@router.get("/{case_id}/clip")
def clip(
    case_id: str,
    normal: str = "y",
    position: float = Query(0.5, ge=0, le=1),
    invert: bool = False,
    time: int | None = Query(None, ge=0),
):
    mesh, _ = _mesh(case_id, time)
    return _bin(lambda: rs.encode(rs.clip_of(mesh, normal, position, invert)))


@router.get("/{case_id}/streamlines")
def streamlines(
    case_id: str,
    seeds: int = Query(10, ge=2, le=30),
    max_length: float | None = Query(None, gt=0),
    time: int | None = Query(None, ge=0),
):
    mesh, _ = _mesh(case_id, time)
    return _bin(lambda: rs.encode(rs.streamlines_of(mesh, seeds, max_length), kind="lines"))


@router.get("/{case_id}/isosurface")
def isosurface(
    case_id: str, field: str = "p", value: float | None = None, time: int | None = Query(None, ge=0)
):
    mesh, _ = _mesh(case_id, time)
    return _bin(lambda: rs.encode(rs.isosurface_of(mesh, field, value)))
