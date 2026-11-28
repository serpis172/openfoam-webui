"""Stream WebSocket: contenuto iniziale, autenticazione, caso inesistente."""

import pytest
from fastapi.testclient import TestClient

from app import sessions
from app.config import settings
from app.main import app


@pytest.fixture
def case_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_root", tmp_path)
    monkeypatch.setattr(settings, "api_key", "")
    monkeypatch.setattr(settings, "auth_mode", "off")
    sessions.reset_state()

    case = tmp_path / "cases" / "case-123456"
    case.mkdir(parents=True)
    (case / "log.simpleFoam").write_text(
        "Time = 1\nSolving for Ux, Initial residual = 0.1\n", encoding="utf-8"
    )
    (case / "case.json").write_text('{"runs": [], "last_job_id": "job-1"}', encoding="utf-8")
    return case


def test_stream_sends_ready_then_snapshot(case_dir):
    client = TestClient(app)

    with client.websocket_connect("/api/live/case/case-123456") as socket:
        ready = socket.receive_json()
        assert ready["type"] == "ready"
        assert ready["case_id"] == "case-123456"

        snapshot = socket.receive_json()

    assert snapshot["type"] == "snapshot"
    assert [log["name"] for log in snapshot["logs"]] == ["log.simpleFoam"]
    assert snapshot["logs"][0]["tail"][0].startswith("Time = 1")


def test_stream_requires_a_session_when_auth_is_on(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_root", tmp_path)
    monkeypatch.setattr(settings, "auth_mode", "password")
    monkeypatch.setattr(settings, "auth_password", "hunter2")
    monkeypatch.setattr(settings, "api_key", "")
    sessions.reset_state()

    case = tmp_path / "cases" / "case-123456"
    case.mkdir(parents=True)

    client = TestClient(app)

    with client.websocket_connect("/api/live/case/case-123456") as socket:
        error = socket.receive_json()

    assert error["type"] == "error"
    assert error["code"] == 401

    sessions.reset_state()


def test_stream_accepts_the_session_cookie(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_root", tmp_path)
    monkeypatch.setattr(settings, "auth_mode", "password")
    monkeypatch.setattr(settings, "auth_username", "tester")
    monkeypatch.setattr(settings, "auth_password", "hunter2")
    monkeypatch.setattr(settings, "api_key", "")
    sessions.reset_state()

    case = tmp_path / "cases" / "case-123456"
    case.mkdir(parents=True)

    client = TestClient(app)
    client.post("/api/auth/login", json={"username": "tester", "password": "hunter2"})

    with client.websocket_connect("/api/live/case/case-123456") as socket:
        ready = socket.receive_json()

    assert ready["type"] == "ready"
    assert ready["user"] == "tester"

    sessions.reset_state()


def test_stream_reports_unknown_case(case_dir):
    client = TestClient(app)

    with client.websocket_connect("/api/live/case/does-not-exist") as socket:
        error = socket.receive_json()

    assert error["code"] == 404
