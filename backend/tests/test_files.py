"""Router files: editor di testo, download, delete e lock del caso.

I test HTTP esistenti coprivano solo upload + un travarsal. Qui invece si
verifica il comportamento che conta quando un job gira: le scritture
devono rispondere 409 (e non lasciare file a meta'), l'autosave della UI
deve restare permesso, e il lock preso dall'API deve essere rilasciato.
"""
import io
import os
import tempfile
import zipfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import fakeredis
import pytest
from app.config import settings
from app.main import app
from app.routers import jobs
from fastapi.testclient import TestClient

client = TestClient(app)


@pytest.fixture
def fake_redis(monkeypatch):
    redis = fakeredis.FakeRedis()
    # files.py chiama case_write_lock -> jobs.redis_client(): patchare il
    # modulo jobs basta per tutte le route che scrivono nel caso.
    monkeypatch.setattr(jobs, "redis_client", lambda: redis)
    return redis


def create_case(name="caso files"):
    return client.post(
        "/api/cases/", json={"name": name, "solver": "simpleFoam"}
    ).json()["id"]


def test_text_roundtrip():
    case_id = create_case()

    saved = client.put(
        f"/api/files/{case_id}/text/system/controlDict",
        json={"content": "FoamFile { version 2.0; }"},
    )
    assert saved.status_code == 200

    read = client.get(f"/api/files/{case_id}/text/system/controlDict")
    assert read.status_code == 200
    assert "version 2.0" in read.json()["content"]


def test_text_write_takes_and_releases_the_case_lock(fake_redis):
    case_id = create_case()

    assert client.put(
        f"/api/files/{case_id}/text/0/U", json={"content": "x"}
    ).status_code == 200

    # il lock dell'API non deve restare appeso: un job non partirebbe piu'
    assert fake_redis.exists(f"lock:case:{case_id}") == 0


def test_text_write_is_409_while_a_job_runs_and_leaves_the_file_alone(fake_redis):
    case_id = create_case()
    target = settings.cases_root / case_id / "0" / "U"
    before = target.read_text()

    fake_redis.set(f"lock:case:{case_id}", "token-del-worker")

    response = client.put(f"/api/files/{case_id}/text/0/U", json={"content": "corrotto"})

    assert response.status_code == 409
    assert target.read_text() == before


def test_ui_state_stays_writable_while_a_job_runs(fake_redis):
    """OpenFOAM non legge mai ui_state.json: bloccare l'autosave del wizard
    mentre la simulazione gira romperebbe solo la UI."""
    case_id = create_case()
    fake_redis.set(f"lock:case:{case_id}", "token-del-worker")

    response = client.put(
        f"/api/files/{case_id}/text/ui_state.json", json={"content": '{"step": 2}'}
    )

    assert response.status_code == 200
    assert '{"step": 2}' in (settings.cases_root / case_id / "ui_state.json").read_text()


def test_upload_is_409_while_a_job_runs(fake_redis):
    case_id = create_case()
    fake_redis.set(f"lock:case:{case_id}", "token-del-worker")

    response = client.post(
        f"/api/files/{case_id}/upload/constant/triSurface/box.stl",
        files={"file": ("box.stl", b"solid box\nendsolid box\n")},
    )

    assert response.status_code == 409
    assert not (settings.cases_root / case_id / "constant/triSurface/box.stl").exists()


def test_delete_is_409_while_a_job_runs(fake_redis):
    case_id = create_case()
    fake_redis.set(f"lock:case:{case_id}", "token-del-worker")

    assert client.delete(f"/api/files/{case_id}/delete/system/controlDict").status_code == 409
    assert (settings.cases_root / case_id / "system/controlDict").exists()


def test_delete_file_and_folder():
    case_id = create_case()
    case_dir = settings.cases_root / case_id

    assert client.delete(f"/api/files/{case_id}/delete/constant/triSurface").status_code == 200
    assert not (case_dir / "constant/triSurface").exists()


def test_delete_of_the_case_root_is_refused():
    """``DELETE .../delete/.`` risolve alla radice del caso: senza guardia
    cancellava l'intero caso bypassando DELETE /cases/{id}."""
    case_id = create_case()

    response = client.delete(f"/api/files/{case_id}/delete/.")

    assert response.status_code == 400
    assert (settings.cases_root / case_id / "case.json").exists()


def test_text_editor_refuses_files_over_2mb():
    case_id = create_case()
    big = settings.cases_root / case_id / "constant" / "big.txt"
    big.write_text("x" * (2 * 1024 * 1024 + 1))

    assert client.get(f"/api/files/{case_id}/text/constant/big.txt").status_code == 413


def test_download_all_returns_a_zip_with_the_case_files():
    case_id = create_case()

    response = client.get(f"/api/files/{case_id}/download-all")

    assert response.status_code == 200
    names = zipfile.ZipFile(io.BytesIO(response.content)).namelist()
    assert "case.json" in names
    assert "system/controlDict" in names


def test_path_traversal_is_rejected_on_every_file_route():
    case_id = create_case()

    assert client.get(f"/api/files/{case_id}/text/%2e%2e/%2e%2e/etc/passwd").status_code == 400
    assert client.get(f"/api/files/{case_id}/download/%2e%2e/%2e%2e/etc/passwd").status_code == 400
    assert client.delete(f"/api/files/{case_id}/delete/%2e%2e/%2e%2e/etc/passwd").status_code == 400
    assert client.post(
        f"/api/files/{case_id}/upload/%2e%2e/%2e%2e/evil.txt",
        files={"file": ("evil.txt", b"x")},
    ).status_code == 400


def test_list_with_prefix_only_scans_that_folder():
    case_id = create_case()
    case_dir = settings.cases_root / case_id
    (case_dir / "constant/triSurface").mkdir(parents=True, exist_ok=True)
    (case_dir / "constant/triSurface/box.stl").write_text("solid box")
    (case_dir / "VTK").mkdir()
    (case_dir / "VTK/internal.vtu").write_text("x")

    paths = [
        f["path"]
        for f in client.get(f"/api/files/{case_id}/list?prefix=constant/triSurface").json()["files"]
    ]

    assert paths == ["constant/triSurface/box.stl"]
