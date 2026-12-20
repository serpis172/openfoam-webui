"""Router files: editor di testo, download, delete e lock del caso.

I test HTTP esistenti coprivano solo upload + un travarsal. Qui invece si
verifica il comportamento che conta quando un job gira: le scritture
devono rispondere 409 (e non lasciare file a meta'), l'autosave della UI
deve restare permesso, e il lock preso dall'API deve essere rilasciato.
"""

import io
import os
import shutil
import tempfile
import zipfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import fakeredis
import pytest
from app.config import settings
from app.main import app
from app.routers import files as files_router
from app.routers import jobs
from fastapi.testclient import TestClient

client = TestClient(app)


@pytest.fixture(autouse=True)
def _clean_cases_after_test():
    """Questo modulo crea molti casi nel DATA_ROOT condiviso: senza pulizia
    il tetto MAX_CASES=100 si esaurisce prima degli ultimi moduli della suite."""
    before = set(settings.cases_root.iterdir()) if settings.cases_root.exists() else set()
    yield
    for path in settings.cases_root.iterdir():
        if path not in before:
            shutil.rmtree(path, ignore_errors=True)


@pytest.fixture
def fake_redis(monkeypatch):
    redis = fakeredis.FakeRedis()
    # files.py chiama case_write_lock -> jobs.redis_client(): patchare il
    # modulo jobs basta per tutte le route che scrivono nel caso.
    monkeypatch.setattr(jobs, "redis_client", lambda: redis)
    return redis


def create_case(name="caso files"):
    return client.post("/api/cases/", json={"name": name, "solver": "simpleFoam"}).json()["id"]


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

    assert client.put(f"/api/files/{case_id}/text/0/U", json={"content": "x"}).status_code == 200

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
    assert (
        client.post(
            f"/api/files/{case_id}/upload/%2e%2e/%2e%2e/evil.txt",
            files={"file": ("evil.txt", b"x")},
        ).status_code
        == 400
    )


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


def test_list_exclude_drops_heavy_folders():
    case_id = create_case()
    case_dir = settings.cases_root / case_id
    for rel in (
        "VTK/0/internal.vtu",
        "processor0/0/U",
        "processor1/0/p",
        "postProcessing/forces/0/forces.dat",
    ):
        target = case_dir / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("x")

    paths = [
        f["path"]
        for f in client.get(f"/api/files/{case_id}/list?exclude=VTK,processor").json()["files"]
    ]

    assert "system/controlDict" in paths
    assert "postProcessing/forces/0/forces.dat" in paths
    assert not any(p.startswith("VTK/") for p in paths)
    assert not any(p.startswith("processor") for p in paths)


def test_download_all_streams_a_valid_zip_without_temp_files():
    """Lo ZIP esce a pezzi dal generatore, senza file temporaneo in /tmp."""
    case_id = create_case()
    case_dir = settings.cases_root / case_id
    (case_dir / "constant").mkdir(exist_ok=True)
    (case_dir / "constant/big.txt").write_bytes(b"riga\n" * 50_000)
    (case_dir / "VTK").mkdir(exist_ok=True)
    (case_dir / "VTK/internal.vtu").write_text("x")

    chunks = list(files_router._stream_zip(case_dir))
    data = b"".join(chunks)
    names = zipfile.ZipFile(io.BytesIO(data)).namelist()

    assert len(chunks) > 1, "lo ZIP deve arrivare in piu' pezzi, non tutto insieme"
    assert "constant/big.txt" in names
    assert not any(name.startswith("VTK/") for name in names)

    response = client.get(f"/api/files/{case_id}/download-all")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    assert f'filename="{case_id}.zip"' in response.headers["content-disposition"]
    assert "case.json" in zipfile.ZipFile(io.BytesIO(response.content)).namelist()


def test_case_json_is_protected_in_file_api():
    case_id = create_case()

    assert (
        client.put(f"/api/files/{case_id}/text/case.json", json={"content": "{}"}).status_code
        == 403
    )
    assert client.delete(f"/api/files/{case_id}/delete/case.json").status_code == 403
    assert (
        client.post(
            f"/api/files/{case_id}/upload/case.json",
            files={"file": ("case.json", b"{}", "application/json")},
        ).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/files/{case_id}/upload/config.json",
            files={"file": ("config.json", b"{}", "application/json")},
        ).status_code
        == 400
    )


def test_upload_failure_keeps_existing_file(fake_redis, monkeypatch):
    monkeypatch.setattr(settings, "max_upload_mb", 0)
    case_id = create_case()
    target = settings.cases_root / case_id / "constant" / "existing.txt"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("originale")

    response = client.post(
        f"/api/files/{case_id}/upload/constant/existing.txt",
        files={"file": ("existing.txt", b"nuovo", "text/plain")},
    )

    assert response.status_code == 413
    assert target.read_text() == "originale"


def test_failed_upload_leaves_no_temp_files(fake_redis, monkeypatch):
    monkeypatch.setattr(settings, "max_upload_mb", 0)
    case_id = create_case()
    target = settings.cases_root / case_id / "constant" / "existing.txt"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("originale")

    response = client.post(
        f"/api/files/{case_id}/upload/constant/existing.txt",
        files={"file": ("existing.txt", b"nuovo", "text/plain")},
    )

    assert response.status_code == 413
    assert target.read_text() == "originale"
    assert [p.name for p in target.parent.iterdir() if p.name.startswith(".existing.txt.")] == []
