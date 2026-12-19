from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.config import settings
from app.errors import ApiError
from app.geometry_analysis import FlowInputs, analyze_stl
from app.routers.jobs import case_write_lock
from app.security import safe_join, validate_case_id

router = APIRouter(tags=["geometry"])


class AnalyzeRequest(BaseModel):
    stl_file: str = Field(min_length=1, max_length=255)
    velocity: float = Field(default=10.0, gt=0, le=1e4, description="m/s")
    nu: float = Field(default=1.5e-5, gt=0, description="viscosita' cinematica m2/s")
    target_yplus: float = Field(default=1.0, gt=0, le=300)
    repair: bool = False


@router.post("/{case_id}/analyze")
def analyze_geometry(case_id: str, payload: AnalyzeRequest):
    """Analisi CAD + suggerimenti (Reynolds, turbolenza, y+, dominio,
    location_in_mesh sicuro). Con repair=true ripara l'STL in place,
    conservando l'originale in constant/triSurface/.original/."""
    validate_case_id(case_id)
    case_dir = safe_join(settings.cases_root, case_id)
    if not case_dir.is_dir():
        raise ApiError(404, "case.not_found", "Caso non trovato")

    # La riparazione riscrive l'STL in place: con un job in corso
    # snappyHexMesh potrebbe leggerlo a meta' scrittura. La sola analisi
    # (repair=false) resta permessa, e' in lettura. Il lock si tiene per
    # tutta la scrittura, non solo per il controllo iniziale.
    path = safe_join(case_dir, f"constant/triSurface/{Path(payload.stl_file).name}")
    if not path.is_file() or path.suffix.lower() != ".stl":
        raise ApiError(404, "geometry.not_found", "File STL non trovato nel caso")

    def _analyze():
        return analyze_stl(
            path,
            FlowInputs(payload.velocity, payload.nu, payload.target_yplus),
            repair=payload.repair,
        )

    try:
        if payload.repair:
            with case_write_lock(case_id):
                return _analyze()
        return _analyze()
    except ValueError as exc:
        raise ApiError(422, "geometry.invalid", str(exc))
