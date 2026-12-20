import math
import shutil
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel, Field, field_validator

from app.cfmesh_domain import read_stl
from app.config import settings
from app.errors import ApiError
from app.geometry_analysis import FlowInputs, analyze_stl
from app.routers.jobs import case_write_lock
from app.security import safe_join, validate_case_id
from app.stl_geometry import analyse_stl, write_ascii_stl

router = APIRouter(tags=["geometry"])


class AnalyzeRequest(BaseModel):
    stl_file: str = Field(min_length=1, max_length=255)
    velocity: float = Field(default=10.0, gt=0, le=1e4, description="m/s")
    nu: float = Field(default=1.5e-5, gt=0, description="viscosita' cinematica m2/s")
    target_yplus: float = Field(default=1.0, gt=0, le=300)
    repair: bool = False


class ScaleRequest(BaseModel):
    stl_file: str = Field(min_length=1, max_length=255)
    factor: float = Field(gt=0, le=1e9, description="fattore di scala (es. 0.001 per mm -> m)")


class TransformRequest(BaseModel):
    stl_file: str = Field(min_length=1, max_length=255)
    translate: list[float] = Field(
        default_factory=lambda: [0.0, 0.0, 0.0], description="spostamento x y z in metri"
    )
    rotate: list[float] = Field(
        default_factory=lambda: [0.0, 0.0, 0.0], description="rotazione x y z in gradi"
    )

    @field_validator("translate", "rotate")
    @classmethod
    def three_components(cls, value: list[float]) -> list[float]:
        if len(value) != 3:
            raise ValueError("servono esattamente 3 componenti (x, y, z)")
        if any(not math.isfinite(v) for v in value):
            raise ValueError("valori non finiti non ammessi")
        return value


def _rotate_relative(point, center, angles):
    """Ruota un punto attorno al centro: X, poi Y, poi Z. Restituisce
    coordinate relative al centro (la traslazione le somma dopo)."""
    x, y, z = (point[i] - center[i] for i in range(3))
    rx, ry, rz = (math.radians(a) for a in angles)
    # rotazione attorno a X
    y, z = y * math.cos(rx) - z * math.sin(rx), y * math.sin(rx) + z * math.cos(rx)
    # rotazione attorno a Y
    x, z = x * math.cos(ry) + z * math.sin(ry), -x * math.sin(ry) + z * math.cos(ry)
    # rotazione attorno a Z
    x, y = x * math.cos(rz) - y * math.sin(rz), x * math.sin(rz) + y * math.cos(rz)
    return (x, y, z)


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


@router.post("/{case_id}/scale")
def scale_geometry(case_id: str, payload: ScaleRequest):
    """Riscala l'STL sul posto (es. mm -> m) conservando l'originale in
    constant/triSurface/.original/. Restituisce le metriche aggiornate.
    """
    validate_case_id(case_id)
    case_dir = safe_join(settings.cases_root, case_id)
    if not case_dir.is_dir():
        raise ApiError(404, "case.not_found", "Caso non trovato")

    if payload.factor < 1e-9:
        raise ApiError(422, "geometry.invalid", "Fattore di scala troppo piccolo")

    path = safe_join(case_dir, f"constant/triSurface/{Path(payload.stl_file).name}")
    if not path.is_file() or path.suffix.lower() != ".stl":
        raise ApiError(404, "geometry.not_found", "File STL non trovato nel caso")

    try:
        with case_write_lock(case_id):
            triangles = read_stl(path)
            if not triangles:
                raise ValueError("Lo STL non contiene triangoli leggibili")

            backup = path.parent / ".original" / path.name
            backup.parent.mkdir(exist_ok=True)
            if not backup.exists():
                shutil.copy2(path, backup)

            scaled = [
                tuple(tuple(coord * payload.factor for coord in point) for point in triangle)
                for triangle in triangles
            ]
            write_ascii_stl(path, scaled, name=path.stem)  # type: ignore[arg-type]
            after = analyse_stl(path)
    except ValueError as exc:
        raise ApiError(422, "geometry.invalid", str(exc))

    return {
        "case_id": case_id,
        "stl_file": path.name,
        "scale_factor": payload.factor,
        "backup": f".original/{path.name}",
        "analysis": after,
        **after,
    }


@router.post("/{case_id}/transform")
def transform_geometry(case_id: str, payload: TransformRequest):
    """Ruota (gradi, attorno al centro dell'STL) e sposta (metri) l'STL sul
    posto, conservando l'originale in constant/triSurface/.original/.
    Restituisce le metriche aggiornate.
    """
    validate_case_id(case_id)
    case_dir = safe_join(settings.cases_root, case_id)
    if not case_dir.is_dir():
        raise ApiError(404, "case.not_found", "Caso non trovato")

    path = safe_join(case_dir, f"constant/triSurface/{Path(payload.stl_file).name}")
    if not path.is_file() or path.suffix.lower() != ".stl":
        raise ApiError(404, "geometry.not_found", "File STL non trovato nel caso")

    if not any(payload.translate) and not any(payload.rotate):
        raise ApiError(422, "geometry.invalid", "Nessuna rotazione o traslazione da applicare")

    try:
        with case_write_lock(case_id):
            triangles = read_stl(path)
            if not triangles:
                raise ValueError("Lo STL non contiene triangoli leggibili")

            backup = path.parent / ".original" / path.name
            backup.parent.mkdir(exist_ok=True)
            if not backup.exists():
                shutil.copy2(path, backup)

            points = [p for triangle in triangles for p in triangle]
            low = [min(p[i] for p in points) for i in range(3)]
            high = [max(p[i] for p in points) for i in range(3)]
            center = [(low[i] + high[i]) / 2.0 for i in range(3)]

            def move(point):
                rotated = _rotate_relative(point, center, payload.rotate)
                # coordinate relative al centro -> centro + traslazione
                return tuple(rotated[i] + center[i] + payload.translate[i] for i in range(3))

            moved = [tuple(move(point) for point in triangle) for triangle in triangles]
            write_ascii_stl(path, moved, name=path.stem)  # type: ignore[arg-type]
            after = analyse_stl(path)
    except ValueError as exc:
        raise ApiError(422, "geometry.invalid", str(exc))

    return {
        "case_id": case_id,
        "stl_file": path.name,
        "translation": payload.translate,
        "rotation": payload.rotate,
        "backup": f".original/{path.name}",
        "analysis": after,
        **after,
    }
