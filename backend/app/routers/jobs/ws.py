"""WebSocket eventi live del caso, con heartbeat applicativo.

Heartbeat: ogni ``HEARTBEAT_INTERVAL_SECONDS`` (20 s) il server invia
``{"type":"ping"}``; il client risponde ``{"type":"pong"}``. Se non arriva
alcun messaggio (pong o altro) entro ``HEARTBEAT_TIMEOUT_SECONDS`` (60 s) la
socket viene chiusa con codice 4408, cosi' una connessione mezza aperta non
resta appesa per sempre. La logica di decisione e' in ``Heartbeat`` per poterla
testare con tempi finti senza dormire davvero.
"""

import asyncio
import hmac
import time

import redis
from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect

from app import sessions
from app.config import settings
from app.logs import tail_lines
from app.residuals import parse_latest_residuals
from app.security import check_case_access, safe_join, validate_case_id

router = APIRouter(tags=["jobs"])

HEARTBEAT_INTERVAL_SECONDS = 20.0
HEARTBEAT_TIMEOUT_SECONDS = 60.0
HEARTBEAT_CLOSE_CODE = 4408


class Heartbeat:
    """Decisioni di ping/timeout con orologio iniettato (test con tempi finti)."""

    def __init__(
        self,
        now: float,
        interval: float = HEARTBEAT_INTERVAL_SECONDS,
        timeout: float = HEARTBEAT_TIMEOUT_SECONDS,
    ):
        self.last_activity = now
        self.last_ping = now
        self.interval = interval
        self.timeout = timeout

    def touch(self, now: float) -> None:
        self.last_activity = now

    def should_ping(self, now: float) -> bool:
        return now - self.last_ping >= self.interval

    def ping_sent(self, now: float) -> None:
        self.last_ping = now

    def timed_out(self, now: float) -> bool:
        return now - self.last_activity >= self.timeout


@router.websocket("/case/{case_id}/ws")
async def case_ws(websocket: WebSocket, case_id: str):
    """Eventi live del caso: snapshot iniziale, eventi Redis e ping/pong."""
    await websocket.accept()
    try:
        validate_case_id(case_id)
        case_dir = safe_join(settings.cases_root, case_id)
        if not case_dir.is_dir():
            await websocket.close(code=4404)
            return

        session_record = sessions.get_session(websocket.cookies.get(sessions.SESSION_COOKIE))
        if session_record is not None:
            from app import security as security_mod

            try:
                identity = security_mod._session_identity(
                    session_record["username"], session_record.get("auth_version", 0)
                )
            except HTTPException:
                await websocket.close(code=4401)
                return
        elif settings.api_key:
            first = await asyncio.wait_for(websocket.receive_json(), timeout=5)
            key = str(first.get("api_key", "")) if isinstance(first, dict) else ""
            if not hmac.compare_digest(key, settings.api_key):
                await websocket.close(code=4401)
                return
            identity = {"username": "api-key", "role": "admin", "source": "api_key"}
        elif sessions.auth_enabled():
            await websocket.close(code=4401)
            return
        else:
            identity = {"username": "anonymous", "role": "admin", "source": "anonymous"}

        websocket.state.identity = identity
        check_case_access(websocket, case_id)

        await websocket.send_json(
            {
                "type": "snapshot",
                "residuals": parse_latest_residuals(case_dir),
                "logs": [
                    {"name": lg.name, "tail": tail_lines(lg, 50)}
                    for lg in sorted(case_dir.glob("log.*"))[-3:]
                ],
            }
        )

        from app.routers import jobs as pkg

        client = pkg.make_async_redis()
        pubsub = client.pubsub()
        await pubsub.subscribe(f"case:{case_id}:events")

        def make_heartbeat() -> Heartbeat:
            return Heartbeat(time.monotonic())

        heartbeat = make_heartbeat()
        try:
            while True:
                message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=0.5)
                if message and message.get("data"):
                    data = message["data"]
                    await websocket.send_text(data.decode() if isinstance(data, bytes) else data)
                now = time.monotonic()
                if heartbeat.timed_out(now):
                    await websocket.close(code=HEARTBEAT_CLOSE_CODE)
                    return
                if heartbeat.should_ping(now):
                    await websocket.send_json({"type": "ping"})
                    heartbeat.ping_sent(now)
                # legge messaggi dal client (pong e attività) senza bloccare
                try:
                    await asyncio.wait_for(websocket.receive_text(), timeout=0.01)
                    heartbeat.touch(now)
                except asyncio.TimeoutError:
                    pass
        finally:
            await pubsub.unsubscribe()
            await pubsub.close()
            await client.aclose()
    except (WebSocketDisconnect, asyncio.TimeoutError):
        pass
    except HTTPException:
        await websocket.close(code=4400)
    except (redis.RedisError, OSError):
        await websocket.close(code=1011)
