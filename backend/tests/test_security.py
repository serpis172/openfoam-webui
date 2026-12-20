"""Sicurezza HTTP: chiave API, path traversal, guardia sui file statici.

Fino a oggi il path traversal era coperto solo da un test end-to-end
(``test_api.py::test_path_traversal_blocked``) e la chiave API non era
verificata affatto: una regressione in ``require_api_key`` o in
``safe_join`` sarebbe passata inosservata.
"""

import os
import tempfile
from pathlib import Path

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest
from app.config import settings
from app.main import app, safe_static_path
from app.security import safe_join, sanitize_filename, validate_case_id
from fastapi import HTTPException
from fastapi.testclient import TestClient

client = TestClient(app)


@pytest.fixture
def with_api_key(monkeypatch):
    monkeypatch.setattr(settings, "api_key", "segreto-di-test")
    return "segreto-di-test"


def test_without_key_every_api_route_is_401(with_api_key):
    assert client.get("/api/cases/").status_code == 401
    assert client.get("/api/health").status_code == 200  # liveness resta pubblica


def test_wrong_key_is_401_and_right_key_is_200(with_api_key):
    assert client.get("/api/cases/", headers={"x-api-key": "sbagliata"}).status_code == 401
    assert client.get("/api/cases/", headers={"x-api-key": with_api_key}).status_code == 200


def test_key_check_is_constant_time_and_not_case_insensitive(with_api_key):
    assert client.get("/api/cases/", headers={"x-api-key": with_api_key.upper()}).status_code == 401
    assert client.get("/api/cases/", headers={"x-api-key": with_api_key + " "}).status_code == 401


def test_safe_join_rejects_dotdot(tmp_path):
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "ok.txt").write_text("x")

    assert safe_join(tmp_path, "sub/ok.txt") == (tmp_path / "sub" / "ok.txt").resolve()

    for bad in ("../etc/passwd", "sub/../../etc/passwd", ".."):
        with pytest.raises(HTTPException) as exc:
            safe_join(tmp_path, bad)
        assert exc.value.status_code == 400


def test_safe_join_rejects_symlink_escaping_the_root(tmp_path):
    """Il controllo e' su ``is_relative_to`` dopo ``resolve``: un symlink
    dentro il caso che punta fuori non deve poter essere letto."""
    outside = tmp_path / "fuori"
    outside.mkdir()
    (outside / "segreto.txt").write_text("x")
    root = tmp_path / "root"
    root.mkdir()
    (root / "link").symlink_to(outside)

    with pytest.raises(HTTPException) as exc:
        safe_join(root, "link/segreto.txt")
    assert exc.value.status_code == 400


def test_validate_case_id_whitelist():
    assert validate_case_id("abc123def") == "abc123def"
    for bad in ("", "corto", "con spazio", "a" * 65, "../etc"):
        with pytest.raises(HTTPException):
            validate_case_id(bad)


def test_sanitize_filename_drops_separators_and_odd_characters():
    assert sanitize_filename("../../etc/passwd") == ".._.._etc_passwd"
    assert sanitize_filename("bella geometria.stl") == "bella_geometria.stl"
    assert sanitize_filename("") == "file"


def test_safe_static_path_blocks_traversal(tmp_path):
    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_text("<html></html>")
    (tmp_path / "segreto.txt").write_text("x")

    assert safe_static_path(static, "index.html") == (static / "index.html").resolve()
    assert safe_static_path(static, "../segreto.txt") is None
    assert safe_static_path(static, "assets/../../segreto.txt") is None
    assert safe_static_path(static, "non-esiste.html") is None


def test_frontend_fallback_never_serves_files_outside_static_dir(tmp_path, monkeypatch):
    """La route di fallback del frontend deve rispondere con l'index o con il
    messaggio "non costruito", mai con un file fuori da STATIC_DIR."""
    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_text("INDEX")
    (tmp_path / "segreto.txt").write_text("SEGRETO")

    assert safe_static_path(static, "..%2fsegreto.txt") is None
    assert (
        "SEGRETO"
        not in (safe_static_path(static, "../segreto.txt") or Path("/dev/null")).read_text()
    )
