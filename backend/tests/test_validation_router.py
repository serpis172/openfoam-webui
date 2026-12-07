"""Router validation: dizionari mancanti, graffe sbilanciate, boundary
disallineate tra blockMeshDict e 0/*."""
import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from app.config import settings
from app.main import app
from app.routers.validation import check_braces, strip_comments
from fastapi.testclient import TestClient

client = TestClient(app)


def create_case(name="caso validation", solver="simpleFoam"):
    return client.post(
        "/api/cases/", json={"name": name, "solver": solver}
    ).json()["id"]


def test_generated_case_is_valid():
    case_id = create_case()

    data = client.post(f"/api/validation/{case_id}/validate").json()

    assert data["valid"] is True, data["errors"]
    # la mesh non e' ancora stata generata: e' un warning, non un errore
    assert any("Mesh non presente" in w for w in data["warnings"])


def test_unbalanced_braces_are_reported():
    case_id = create_case()
    (settings.cases_root / case_id / "system/controlDict").write_text("FoamFile\n{\n")

    data = client.post(f"/api/validation/{case_id}/validate").json()

    assert data["valid"] is False
    assert any("controlDict" in e for e in data["errors"])


def test_missing_required_file_is_reported():
    case_id = create_case()
    (settings.cases_root / case_id / "0/p").unlink()

    data = client.post(f"/api/validation/{case_id}/validate").json()

    assert data["valid"] is False
    assert any("0/p" in e for e in data["errors"])


def test_boundary_missing_from_field_file_is_reported():
    case_id = create_case()
    u_file = settings.cases_root / case_id / "0/U"
    u_file.write_text("FoamFile {}\n\nboundaryField\n{\n}\n")

    data = client.post(f"/api/validation/{case_id}/validate").json()

    assert data["valid"] is False
    assert any("0/U mancano le boundary" in e for e in data["errors"])


def test_unknown_case_is_404():
    assert client.post("/api/validation/nonesistente123/validate").status_code == 404


def test_comment_stripping_does_not_count_braces_in_comments():
    text = "a { // }\n/* } */ b }\n"

    assert strip_comments(text).count("{") == 1
    assert check_braces(strip_comments(text)) == []
    assert check_braces("a {") != []
