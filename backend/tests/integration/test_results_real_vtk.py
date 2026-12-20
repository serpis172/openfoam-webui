"""Test di integrazione: il viewer legge un output reale di foamToVTK.

I test in test_results.py usano mesh sintetiche (PyVista ImageData). Qui si
verifica che la lettura, la conversione cella->punto e tutti i filtri
funzionino su un .vtu prodotto da un caso OpenFOAM vero, con i campi U e p
che il solver scrive davvero.
"""

import os
import subprocess
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from pathlib import Path

import numpy as np
import pytest
import pyvista as pv
from app import results_service as rs
from app.config import settings
from app.foam_templates.dicts import generate_case_files
from app.models import BoundaryCondition, CaseConfig, MeshSettings, PhysicsConfig

BASHRC = os.environ.get("OPENFOAM_BASHRC", "")

pytestmark = pytest.mark.skipif(
    not (BASHRC and Path(BASHRC).is_file()),
    reason="OpenFOAM non disponibile (OPENFOAM_BASHRC non impostato o inesistente)",
)


def _run(case_dir: Path, *cmd: str) -> None:
    proc = subprocess.run(
        [
            "bash",
            "-c",
            # Vedi test_openfoam_meshing.run_foam: azzera "$@" prima di
            # source, altrimenti etc/bashrc ricorre su se stesso.
            'bashrc="$1"; shift; cmd=("$@"); set --; '
            'source "$bashrc" >/dev/null 2>&1; exec "${cmd[@]}"',
            "foam",
            BASHRC,
            *cmd,
        ],
        cwd=case_dir,
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert proc.returncode == 0, f"{' '.join(cmd)} fallito:\\n{proc.stdout + proc.stderr}"[-1500:]


def test_results_filters_on_real_foam_output(tmp_path):
    case_dir = tmp_path / "real"
    config = CaseConfig(
        mesh=MeshSettings(cells=[10, 6, 6]),
        physics=PhysicsConfig(solver="simpleFoam", end_time=0.1, write_interval=1, delta_t=0.1),
    )
    generate_case_files(case_dir, config, {"solver": "simpleFoam"})
    _run(case_dir, "blockMesh")
    _run(case_dir, "simpleFoam")
    _run(case_dir, "foamToVTK", "-latestTime")

    # Il servizio risultati lavora su case_dir/VTK: punta DATA_ROOT al tmp.
    cid = "realcase"
    target = settings.cases_root / cid
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        import shutil

        shutil.rmtree(target)
    # results_service si aspetta case_dir/VTK: sposta il caso generato.
    import shutil as _sh

    _sh.copytree(case_dir, target)

    times = rs.list_times(target)
    assert times, "nessun tempo VTK trovato nell'output reale"
    mesh, entry = rs.load_mesh(target, None)
    assert mesh.n_points > 0 and mesh.n_cells > 0

    fields = {f["name"]: f for f in rs.field_info(mesh)}
    # simpleFoam scrive almeno U e p
    assert "U" in fields and fields["U"]["type"] == "vector"
    assert "p" in fields

    # Nessun NaN nei campi
    for name in ("U", "p"):
        arr = np.asarray(mesh.point_data[name])
        assert not np.isnan(arr).any()

    # Ogni filtro deve produrre geometria non vuota
    surf = rs.surface_of(mesh)
    assert surf.n_points > 0
    sl = rs.slice_of(mesh, "x", 0.5)
    assert sl.n_points > 0
    cl = rs.clip_of(mesh, "x", 0.5, False)
    assert cl.n_points > 0
    iso = rs.isosurface_of(mesh, "p", None)
    assert iso.n_points > 0

    # Encode/decode round-trip: i buffer hanno la lunghezza dichiarata
    header, buffers = rs.decode(rs.encode(surf))
    assert header["n_points"] == surf.n_points
    assert buffers["positions"].size == 3 * surf.n_points

    rs.clear_cache()
