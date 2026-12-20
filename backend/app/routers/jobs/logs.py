"""Log e residui di un caso."""

from fastapi import APIRouter
from fastapi.responses import FileResponse

from app.errors import ApiError
from app.logs import tail_lines
from app.residuals import parse_latest_residuals
from app.security import safe_join

from .state import case_dir_or_404

router = APIRouter(tags=["jobs"])


@router.get("/case/{case_id}/residuals")
def case_residuals(case_id: str):
    case_dir = case_dir_or_404(case_id)
    residuals = parse_latest_residuals(case_dir)
    return {"case_id": case_id, "residuals": residuals}


@router.get("/case/{case_id}/logs")
def case_logs(case_id: str, tail: int = 100):
    case_dir = case_dir_or_404(case_id)
    limit = max(1, min(tail, 2000))
    logs = []
    for log in sorted(case_dir.glob("log.*")):
        logs.append(
            {
                "name": log.name,
                "size": log.stat().st_size,
                "tail": tail_lines(log, limit),
            }
        )
    return {"case_id": case_id, "logs": logs}


@router.get("/case/{case_id}/log/{log_name}")
def case_log_content(
    case_id: str,
    log_name: str,
    tail: int = 200,
    q: str | None = None,
    matching: int = 5000,
):
    """Coda del log; con ``q`` filtra le righe (case-insensitive)."""
    case_dir = case_dir_or_404(case_id)
    log_path = safe_join(case_dir, log_name)

    if not log_path.exists() or not log_path.is_file():
        raise ApiError(404, "log.not_found", "Log non trovato")

    limit = max(1, min(tail, 5000))

    if not q:
        return {
            "log": log_name,
            "size": log_path.stat().st_size,
            "tail": tail_lines(log_path, limit),
            "query": None,
            "matches": None,
        }

    needle = q.lower()
    scan = max(1, min(matching, 50_000))
    lines = tail_lines(log_path, scan)
    found = [line for line in lines if needle in line.lower()]

    return {
        "log": log_name,
        "size": log_path.stat().st_size,
        "tail": found[-limit:],
        "query": q,
        "matches": len(found),
        "scanned": len(lines),
    }


@router.get("/case/{case_id}/log/{log_name}/download")
def case_log_download(case_id: str, log_name: str):
    case_dir = case_dir_or_404(case_id)
    log_path = safe_join(case_dir, log_name)

    if not log_path.exists() or not log_path.is_file():
        raise ApiError(404, "log.not_found", "Log non trovato")

    return FileResponse(
        log_path,
        media_type="text/plain; charset=utf-8",
        filename=log_name,
        headers={"Cache-Control": "no-store"},
    )
