"""Stream live di log e residui via WebSocket.

Il polling esistente (`GET /jobs/case/{id}/logs` a 3 s, `/residuals` a 2 s)
costringe il client a richiedere tutto anche quando nulla e' cambiato, e con
3-4 casi aperti si moltiplicano le richieste. Qui il server tiene la
connessione e spinge solo cio' che e' cambiato: i log sono tail di 200 righe
per file, confrontati con lo stato precedente.

L'autenticazione passa dal cookie di sessione: il browser non puo' impostare
header custom su un WebSocket, quindi la API key si accetta come query
parameter per client non-browser (script, test), mentre la UI usa il cookie
HttpOnly che ha gia'.
"""

import asyncio
import hmac
import json
import time
from pathlib import Path

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app import security, sessions
from app.config import settings
from app.residuals import parse_latest_residuals
from app.security import safe_join, validate_case_id

router = APIRouter(tags=["live"])

# Il client puo' chiedere una coda piu' corta, ma non piu' lunga: 200 righe
# sono gia' ~20 KB per file e fino a 3 file per messaggio.
MAX_TAIL = 200
DEFAULT_TAIL = 80
PUSH_INTERVAL_SECONDS = 1.0
MAX_SESSION_SECONDS = 8 * 3600


def _authorize(websocket: WebSocket, token: str | None) -> str | None:
    if token and settings.api_key and hmac.compare_digest(token, settings.api_key):
        return "api-key"

    record = security.session_from_cookies(websocket.cookies)
    if record is not None:
        return record["username"]

    if not sessions.auth_enabled() and not settings.api_key:
        return "anonymous"

    return None


def _tail(path: Path, tail: int) -> list[str]:
    try:
        return path.read_text(errors="ignore").splitlines()[-tail:]
    except OSError:
        return []


def _snapshot(case_dir: Path, prev_logs: dict[str, list[str]], tail: int) -> tuple[dict, dict]:
    logs = sorted(case_dir.glob("log.*"))
    changed_logs = []

    for log in logs[-3:]:
        lines = _tail(log, tail)
        if prev_logs.get(log.name) != lines:
            prev_logs[log.name] = lines
            changed_logs.append(
                {
                    "name": log.name,
                    "tail": lines,
                    "size": log.stat().st_size if log.exists() else 0,
                }
            )

    residuals = parse_latest_residuals(case_dir)

    meta = {}
    meta_file = case_dir / "case.json"
    if meta_file.exists():
        try:
            meta = json.loads(meta_file.read_text())
        except (OSError, json.JSONDecodeError):
            meta = {}

    return {
        "logs": changed_logs,
        "log_names": [log.name for log in logs],
        "residuals": residuals,
        "last_job_id": meta.get("last_job_id"),
        "runs": (meta.get("runs") or [])[-5:],
        "server_time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }, prev_logs


@router.websocket("/case/{case_id}")
async def case_socket(websocket: WebSocket, case_id: str, token: str | None = None):
    identity = _authorize(websocket, token)

    await websocket.accept()

    if identity is None:
        # 4401 e' nel range applicativo: il client sa che deve rifare login
        # invece di riprovare all'infinito.
        await websocket.send_json(
            {"type": "error", "code": 401, "detail": "Autenticazione richiesta"}
        )
        await websocket.close(code=4401)
        return

    try:
        validate_case_id(case_id)
        case_dir = safe_join(settings.cases_root, case_id)
    except Exception:
        await websocket.send_json(
            {"type": "error", "code": 404, "detail": "Caso non trovato"}
        )
        await websocket.close(code=4404)
        return

    if not case_dir.exists():
        await websocket.send_json(
            {"type": "error", "code": 404, "detail": "Caso non trovato"}
        )
        await websocket.close(code=4404)
        return

    tail = DEFAULT_TAIL
    prev_logs: dict[str, list[str]] = {}
    started = time.monotonic()

    await websocket.send_json({"type": "ready", "case_id": case_id, "user": identity})

    try:
        while time.monotonic() - started < MAX_SESSION_SECONDS:
            # Un messaggio del client non deve bloccare il push: si legge
            # con timeout zero e si continua.
            try:
                message = await asyncio.wait_for(websocket.receive_text(), timeout=0.01)
                try:
                    payload = json.loads(message)
                except json.JSONDecodeError:
                    payload = {}

                if isinstance(payload, dict):
                    if payload.get("type") == "ping":
                        await websocket.send_json({"type": "pong", "server_time": time.time()})
                    elif payload.get("type") == "set_tail" and isinstance(payload.get("tail"), int):
                        tail = max(10, min(MAX_TAIL, payload["tail"]))
                        prev_logs.clear()  # forza un reinvio con la nuova coda
            except asyncio.TimeoutError:
                pass

            snapshot, prev_logs = await asyncio.to_thread(
                _snapshot, case_dir, prev_logs, tail
            )
            await websocket.send_json({"type": "snapshot", **snapshot})
            await asyncio.sleep(PUSH_INTERVAL_SECONDS)
    except WebSocketDisconnect:
        return
    except RuntimeError:
        # send su socket gia' chiuso dal client
        return
