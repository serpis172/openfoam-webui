"""Esportazione CSV di forze e residui.

Il formato di `forces.dat` ha due trappole che questi test coprono: le terne
sono tre (pressione, viscoso, poroso) e vanno sommate, e le righe di commento
iniziano con `#`. Un parser che sbaglia la somma produce un Cd piu' basso del
vero senza nessun errore visibile, che e' il tipo di bug peggiore.
"""

import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())

from pathlib import Path

import pytest
from app.case_series import forces_csv, parse_forces, parse_residuals, residuals_csv
from app.config import settings
from app.main import app
from fastapi.testclient import TestClient

client = TestClient(app)

FORCES = """# Force coefficients
# Time forces(pressure viscous porous) moment(pressure viscous porous)
0 ((1 0 0) (0.5 0 0) (0 0 0)) ((0 0 1) (0 0 0) (0 0 0))
1 ((2 0 0) (0.5 0 0) (0 0 0)) ((0 0 2) (0 0 0) (0 0 0))
"""


def _case_dir() -> Path:
    case_dir = Path(tempfile.mkdtemp())
    (case_dir / "postProcessing/forces/0").mkdir(parents=True)
    (case_dir / "postProcessing/forces/0/forces.dat").write_text(FORCES)
    (case_dir / "postProcessing/residuals.json").write_text(
        '{"p": [1e-1, 1e-2], "U": [2e-1, 2e-2, 2e-3]}'
    )
    return case_dir


def test_forces_sum_the_three_contributions():
    rows = parse_forces(_case_dir())

    assert len(rows) == 2
    assert rows[0]["time"] == 0
    # 1 (pressione) + 0.5 (viscoso) + 0 (poroso)
    assert rows[0]["fx"] == 1.5
    # Il momento ha una sola componente non nulla, su z.
    assert rows[0]["mx"] == 0.0
    assert rows[0]["mz"] == 1.0
    assert rows[1]["fx"] == 2.5
    assert rows[1]["mz"] == 2.0


def test_forces_csv_has_a_header_and_one_row_per_step():
    lines = forces_csv(_case_dir()).strip().splitlines()

    assert lines[0] == "time,fx,fy,fz,mx,my,mz"
    assert len(lines) == 3
    assert lines[1].startswith("0,1.5,")


def test_missing_forces_produce_an_empty_but_valid_csv():
    empty = Path(tempfile.mkdtemp())

    assert forces_csv(empty) == "time,fx,fy,fz,mx,my,mz\n"
    assert parse_forces(empty) == []


def test_residuals_csv_pads_shorter_series_instead_of_inventing_values():
    lines = residuals_csv(_case_dir()).strip().splitlines()

    # Campi in ordine alfabetico, come in ogni CSV generato da un dizionario.
    assert lines[0] == "sample,U,p"
    # U ha un campione in piu' di p: l'ultima riga deve avere la cella p
    # vuota, non ripetere l'ultimo residuo di p.
    assert lines[1] == "0,0.2,0.1"
    assert lines[3].endswith(",")
    assert len(lines) == 4


def test_residual_series_ignores_non_numeric_entries():
    case_dir = Path(tempfile.mkdtemp())
    (case_dir / "postProcessing").mkdir(parents=True)
    (case_dir / "postProcessing/residuals.json").write_text('{"p": [1e-3, "x", null]}')

    assert parse_residuals(case_dir) == {"p": [1e-3]}


def test_export_endpoint_serves_a_downloadable_csv():
    case_id = client.post(
        "/api/cases/", json={"name": "Export CSV", "solver": "simpleFoam"}
    ).json()["id"]

    case_dir = settings.cases_root / case_id
    (case_dir / "postProcessing/forces/0").mkdir(parents=True, exist_ok=True)
    (case_dir / "postProcessing/forces/0/forces.dat").write_text(FORCES)

    response = client.get(f"/api/jobs/case/{case_id}/export/forces.csv")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert "attachment" in response.headers["content-disposition"]
    assert response.text.startswith("time,fx,fy,fz,mx,my,mz")


def test_forces_endpoint_returns_cd_cl_cm_and_center_of_pressure():
    case_id = client.post("/api/cases/", json={"name": "Forze", "solver": "simpleFoam"}).json()[
        "id"
    ]

    case_dir = settings.cases_root / case_id
    (case_dir / "postProcessing/forces/0").mkdir(parents=True, exist_ok=True)
    (case_dir / "postProcessing/forces/0/forces.dat").write_text(FORCES)

    body = client.get(
        f"/api/jobs/case/{case_id}/forces",
        params={
            "velocity": 10,
            "area": 2,
            "rho": 1.225,
            "chord": 0.5,
            "moment_axis": "z",
        },
    ).json()

    # Ultimo campione: F = (2.5, 0, 0), M = (0, 0, 2): il momento e' su z.
    assert body["samples"] == 2
    assert body["series"][-1]["cd"] == pytest.approx(2.5 / (0.5 * 1.225 * 100 * 2))
    assert body["series"][-1]["cl"] == 0
    assert body["series"][-1]["cm"] == pytest.approx(2.0 / (0.5 * 1.225 * 100 * 2 * 0.5))
    # Centro di pressione: r = (F x M) / |F|^2, con origine in (0, 0, 0).
    assert body["center_of_pressure"] == pytest.approx([0.0, -0.8, 0.0])
    # Il momento residuo attorno a quel punto e' nullo: forze e momenti coerenti.
    assert body["balance"]["moment"] == pytest.approx([0.0, 0.0, 0.0])


def test_forces_endpoint_rejects_invalid_axes_and_reference():
    case_id = client.post(
        "/api/cases/", json={"name": "Forze errate", "solver": "simpleFoam"}
    ).json()["id"]

    assert (
        client.get(f"/api/jobs/case/{case_id}/forces", params={"drag_axis": "w"}).status_code == 422
    )
    assert client.get(f"/api/jobs/case/{case_id}/forces", params={"area": 0}).status_code == 422


def test_log_search_filters_lines_and_reports_matches():
    case_id = client.post(
        "/api/cases/", json={"name": "Log search", "solver": "simpleFoam"}
    ).json()["id"]

    case_dir = settings.cases_root / case_id
    (case_dir / "log.simpleFoam").write_text("start\nFatal error: bad mesh\ndone\n")

    body = client.get(f"/api/jobs/case/{case_id}/log/log.simpleFoam", params={"q": "error"}).json()

    assert body["tail"] == ["Fatal error: bad mesh"]
    assert body["matches"] == 1
    assert body["scanned"] == 3


def test_export_endpoint_rejects_an_unknown_kind():
    case_id = client.post(
        "/api/cases/", json={"name": "Export sconosciuto", "solver": "simpleFoam"}
    ).json()["id"]

    assert client.get(f"/api/jobs/case/{case_id}/export/vorticity.csv").status_code == 404
