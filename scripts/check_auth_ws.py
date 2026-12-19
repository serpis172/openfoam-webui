#!/usr/bin/env python3
"""Verifica login, sessione e WebSocket contro un backend con Redis reale.

Uso (CI e2e, Fase A8 del 16° ciclo):
    python scripts/check_auth_ws.py [base_url]

Il backend deve girare con AUTH_MODE=password, AUTH_PASSWORD=e2e-password,
API_KEY=e2e-api-key e REDIS_URL verso un Redis reale. Lo script:
1. controlla che il login sia richiesto;
2. fa login e verifica la sessione con il cookie;
3. crea un caso con X-API-Key;
4. apre il WebSocket del caso con il cookie di sessione e attende lo snapshot;
5. fa logout e verifica che la sessione non sia piu' valida.
"""

import asyncio
import http.cookiejar
import json
import os
import sys
import urllib.error
import urllib.request

import websockets

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8001"
API_KEY = os.environ.get("E2E_API_KEY", "e2e-api-key")
USERNAME = os.environ.get("E2E_USERNAME", "admin")
PASSWORD = os.environ.get("E2E_PASSWORD", "e2e-password")
WS_BASE = BASE.replace("http://", "ws://").replace("https://", "wss://")


class Client:
    def __init__(self) -> None:
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def cookie_header(self) -> str:
        return "; ".join(f"{c.name}={c.value}" for c in self.jar)

    def csrf(self) -> str:
        for c in self.jar:
            if c.name == "ofweb_csrf":
                return c.value
        return ""

    def request(self, method: str, path: str, body: dict | None = None, headers: dict | None = None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(BASE + path, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        for key, value in (headers or {}).items():
            req.add_header(key, value)
        try:
            with self.opener.open(req, timeout=15) as resp:
                return resp.status, json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            try:
                payload = json.loads(raw or b"{}")
            except ValueError:
                payload = {"raw": raw.decode(errors="replace")}
            return exc.code, payload


def check(condition: bool, message: str) -> None:
    if not condition:
        raise SystemExit(f"FALLITO: {message}")
    print(f"ok - {message}")


async def check_websocket(case_id: str, cookie: str) -> None:
    url = f"{WS_BASE}/api/jobs/case/{case_id}/ws"
    async with websockets.connect(url, additional_headers={"Cookie": cookie}) as ws:
        raw = await asyncio.wait_for(ws.recv(), timeout=15)
        message = json.loads(raw)
        check(message.get("type") == "snapshot", "WebSocket: snapshot iniziale ricevuto")


def main() -> None:
    client = Client()
    status, mode = client.request("GET", "/api/auth/mode")
    check(status == 200 and mode.get("required") is True, "login richiesto (AUTH_MODE=password)")

    status, login = client.request(
        "POST", "/api/auth/login", {"username": USERNAME, "password": PASSWORD}
    )
    check(status == 200 and login.get("authenticated") is True, "login riuscito")
    check(bool(client.cookie_header()), "cookie di sessione impostato")

    status, session = client.request("GET", "/api/auth/session")
    check(status == 200 and session.get("authenticated") is True, "sessione valida in Redis")

    status, case = client.request(
        "POST", "/api/cases/", {"name": "e2e-auth-ws"}, {"X-API-Key": API_KEY}
    )
    check(status in (200, 201) and bool(case.get("id")), "caso creato con X-API-Key")
    case_id = case["id"]

    asyncio.run(check_websocket(case_id, client.cookie_header()))

    headers = {"X-CSRF-Token": client.csrf()} if client.csrf() else {}
    status, logout = client.request("POST", "/api/auth/logout", {}, headers)
    check(status == 200 and logout.get("authenticated") is False, "logout riuscito")

    status, session = client.request("GET", "/api/auth/session")
    check(status == 200 and not session.get("authenticated"), "sessione revocata dopo il logout")
    print("Verifica login/sessione/WebSocket completata.")


if __name__ == "__main__":
    main()
