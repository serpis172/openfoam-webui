"""Controllo dei servizi WebUI (restart/stop) tramite Docker Engine API.

Serve ai pulsanti "Riavvia" e "Arresta" nella pagina Impostazioni: parla
con il socket Docker montato nell'API (``WEBUI_CONTROL_ENABLED=true``) e
ferma/riavvia i container del progetto Compose. Se il socket non e'
disponibile l'endpoint risponde 503 con le istruzioni per usare
``./scripts/webui.sh``. Solo gli amministratori possono chiamarlo.
"""

from __future__ import annotations

import http.client
import json
import socket
import threading
import time
import urllib.parse
from pathlib import Path

from fastapi import APIRouter, Request

from app.config import settings
from app.errors import ApiError
from app.security import current_identity

router = APIRouter(tags=["system"])

# L'API si riavvia/ferma per ultima: prima il worker e Redis, cosi' il
# frontend resta raggiungibile il piu' possibile e la risposta parte.
_ORDER = ("worker", "redis", "api")


class _UnixConnection(http.client.HTTPConnection):
    def __init__(self, socket_path: str, timeout: float = 10.0):
        super().__init__("localhost", timeout=timeout)
        self.socket_path = socket_path

    def connect(self) -> None:  # pragma: no cover - socket reale
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.socket_path)


def _docker_request(method: str, path: str, socket_path: str, timeout: float = 10.0):
    conn = _UnixConnection(socket_path, timeout=timeout)
    try:
        conn.request(method, path)
        response = conn.getresponse()
        body = response.read()
        return response.status, body
    finally:
        conn.close()


def _compose_containers(socket_path: str, project: str) -> list[dict]:
    filters = json.dumps({"label": [f"com.docker.compose.project={project}"]})
    query = urllib.parse.urlencode({"all": 1, "filters": filters})
    status, body = _docker_request("GET", f"/containers/json?{query}", socket_path)
    if status != 200:
        raise RuntimeError(f"Docker API ha risposto {status}")
    try:
        data = json.loads(body.decode("utf-8", errors="ignore"))
    except json.JSONDecodeError as exc:
        raise RuntimeError("Risposta Docker API non valida") from exc
    return data if isinstance(data, list) else []


def _ordered_targets(containers: list[dict]) -> list[tuple[str, str]]:
    """[(service, container_id)] in ordine di arresto: app, worker, redis, api."""
    targets: list[tuple[str, str]] = []
    for service in _ORDER:
        for c in containers:
            labels = c.get("Labels") or {}
            if labels.get("com.docker.compose.service") == service:
                cid = str(c.get("Id") or "")
                if cid:
                    targets.append((service, cid))
    return targets


def _run_action(action: str, targets: list[tuple[str, str]], socket_path: str) -> None:
    # Piccola attesa: la risposta HTTP arriva al browser prima che il
    # container api venga fermato/riavviato (altrimenti la richiesta cade).
    time.sleep(0.8)
    for _service, cid in targets:
        try:
            _docker_request("POST", f"/containers/{cid}/{action}?t=10", socket_path)
        except Exception:
            # Se un container non risponde continuiamo con gli altri: il
            # controllo e' best effort e i comandi host restano disponibili.
            continue


def _execute(action: str, request: Request) -> dict:
    identity = current_identity(request)
    if identity.get("role") != "admin":
        raise ApiError(
            403, "admin.required", "Solo gli amministratori possono controllare i servizi"
        )

    socket_path = settings.docker_socket
    if not settings.webui_control_enabled or not Path(socket_path).exists():
        raise ApiError(
            503,
            "system.control_unavailable",
            "Controllo servizi non disponibile: avvia/ferma la WebUI dal terminale "
            "con ./scripts/webui.sh start|stop|restart, oppure abilita il socket Docker "
            "nell'API (WEBUI_CONTROL_ENABLED=true).",
        )

    try:
        containers = _compose_containers(socket_path, settings.compose_project)
        targets = _ordered_targets(containers)
    except Exception as exc:
        raise ApiError(503, "system.control_failed", f"Docker non raggiungibile: {exc}") from exc

    if not targets:
        raise ApiError(
            503,
            "system.control_failed",
            f"Nessun container del progetto Compose {settings.compose_project!r} trovato.",
        )

    thread = threading.Thread(
        target=_run_action,
        args=(action, targets, socket_path),
        daemon=True,
    )
    thread.start()
    return {
        "status": "restarting" if action == "restart" else "stopping",
        "services": [service for service, _cid in targets],
    }


@router.post("/restart")
def restart_webui(request: Request):
    """Riavvia worker, Redis e API (frontend incluso) nell'ordine sicuro."""
    return _execute("restart", request)


@router.post("/stop")
def stop_webui(request: Request):
    """Arresta worker, Redis e API; non cancella volumi e dati."""
    return _execute("stop", request)
