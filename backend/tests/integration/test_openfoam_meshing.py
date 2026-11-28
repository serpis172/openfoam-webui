"""Test di integrazione con OpenFOAM REALE (ROADMAP.md, voce T6).

Ogni altro test di questa suite si ferma a "il file generato ha il
contenuto atteso" o "foamlib riesce a rileggerlo". Nessuno provava che
blockMesh/snappyHexMesh/checkMesh/il solver accettassero davvero i file
prodotti da templates_generator.py: e' li' che nascevano i "meshing fail".

Questi test girano solo se OpenFOAM e' raggiungibile: OPENFOAM_BASHRC
punta a uno script esistente (uso locale, container worker) oppure i
comandi sono gia' nel PATH (job CI `openfoam-integration`, dove
`gerlero/setup-openfoam` esporta FOAM_* e PATH). Altrove vengono saltati,
cosi' `pytest tests` resta eseguibile senza OpenFOAM.

Se un test qui fallisce, il messaggio contiene la coda del log del comando
OpenFOAM: e' quasi sempre una segnalazione reale di un dict generato male.
"""

import os
import re
import shutil
import subprocess
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from pathlib import Path

import numpy as np
import pytest

from app.models import BoundaryCondition, CaseConfig, MeshSettings, PhysicsConfig
from app.templates_generator import generate_case_files

BASHRC = os.environ.get("OPENFOAM_BASHRC", "")
HAS_BASHRC = bool(BASHRC) and Path(BASHRC).is_file()

pytestmark = pytest.mark.skipif(
    not (HAS_BASHRC or shutil.which("blockMesh")),
    reason="OpenFOAM non disponibile (OPENFOAM_BASHRC assente e blockMesh non nel PATH)",
)


def run_foam(case_dir: Path, *cmd: str, timeout: int = 900) -> str:
    """Esegue un comando OpenFOAM nel caso.

    Con OPENFOAM_BASHRC l'ambiente viene caricato in una subshell, come fa
    il worker; senza, si usa l'ambiente corrente (CI, dove OpenFOAM e' gia'
    attivo).
    """
    if HAS_BASHRC:
        argv = ["bash", "-c", 'source "$1" >/dev/null 2>&1; shift; exec "$@"', "foam", BASHRC, *cmd]
    else:
        argv = list(cmd)

    proc = subprocess.run(
        argv,
        cwd=case_dir,
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    output = proc.stdout + proc.stderr
    tail = "\n".join(output.splitlines()[-40:])
    assert proc.returncode == 0, f"`{' '.join(cmd)}` fallito (rc={proc.returncode}):\n{tail}"
    return output


def patch_names(case_dir: Path) -> set:
    text = (case_dir / "constant/polyMesh/boundary").read_text()
    return set(re.findall(r"^ {4}([^\s{}]+)\s*\n\s*\{", text, re.MULTILINE))


def write_cube_stl(path: Path, name: str, half: float = 0.5) -> None:
    h = half
    faces = [
        [(h, -h, -h), (h, h, -h), (h, h, h), (h, -h, h)],
        [(-h, -h, -h), (-h, -h, h), (-h, h, h), (-h, h, -h)],
        [(-h, h, -h), (-h, h, h), (h, h, h), (h, h, -h)],
        [(-h, -h, -h), (h, -h, -h), (h, -h, h), (-h, -h, h)],
        [(-h, -h, h), (h, -h, h), (h, h, h), (-h, h, h)],
        [(-h, -h, -h), (-h, h, -h), (h, h, -h), (h, -h, -h)],
    ]
    lines = [f"solid {name}"]
    for quad in faces:
        for tri in ((quad[0], quad[1], quad[2]), (quad[0], quad[2], quad[3])):
            a, b, c = (np.array(v, dtype=float) for v in tri)
            n = np.cross(b - a, c - a)
            n = n / np.linalg.norm(n)
            lines.append(f"  facet normal {n[0]:.6f} {n[1]:.6f} {n[2]:.6f}")
            lines.append("    outer loop")
            for v in tri:
                lines.append(f"      vertex {v[0]:.6f} {v[1]:.6f} {v[2]:.6f}")
            lines.append("    endloop")
            lines.append("  endfacet")
    lines.append(f"endsolid {name}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n")


@pytest.fixture
def block_case(tmp_path):
    config = CaseConfig(
        mesh=MeshSettings(cells=[12, 6, 6]),
        physics=PhysicsConfig(end_time=3, write_interval=3),
    )
    generate_case_files(tmp_path, config, {"solver": "simpleFoam"})
    return tmp_path


@pytest.fixture
def snappy_case(tmp_path):
    config = CaseConfig(
        mesh=MeshSettings(
            mesh_type="snappyHexMesh",
            stl_file="box.stl",
            domain_min=[-2, -2, -2],
            domain_max=[2, 2, 2],
            cells=[8, 8, 8],
            location_in_mesh=[1.5, 1.5, 1.5],
            surface_refinement=1,
            layers=0,
        ),
        boundaries=[
            BoundaryCondition(name="inlet"),
            BoundaryCondition(name="outlet", U_type="zeroGradient", p_type="fixedValue"),
            BoundaryCondition(name="walls", patch_type="wall", U_type="noSlip"),
            BoundaryCondition(name="box", patch_type="wall", U_type="noSlip"),
        ],
        physics=PhysicsConfig(end_time=2, write_interval=2),
    )
    generate_case_files(tmp_path, config, {"solver": "simpleFoam"})
    write_cube_stl(tmp_path / "constant/triSurface/box.stl", "box")
    return tmp_path


def test_blockmesh_and_checkmesh(block_case):
    run_foam(block_case, "blockMesh")
    assert {"inlet", "outlet", "walls"} <= patch_names(block_case)
    assert "Mesh OK" in run_foam(block_case, "checkMesh")


def test_solver_runs_on_generated_blockmesh_case(block_case):
    run_foam(block_case, "blockMesh")
    log = run_foam(block_case, "simpleFoam")
    assert "End" in log


def test_snappyhexmesh_creates_patch_named_like_stl(snappy_case):
    run_foam(snappy_case, "blockMesh")
    run_foam(snappy_case, "snappyHexMesh", "-overwrite")
    names = patch_names(snappy_case)
    assert "box" in names, f"patch presenti dopo snappyHexMesh: {sorted(names)}"
    assert "Mesh OK" in run_foam(snappy_case, "checkMesh")


def test_solver_runs_on_snappyhexmesh_case(snappy_case):
    run_foam(snappy_case, "blockMesh")
    run_foam(snappy_case, "snappyHexMesh", "-overwrite")
    assert "End" in run_foam(snappy_case, "simpleFoam")


# Ogni voce e' una famiglia di solver/turbolenza che la UI sa configurare:
# ognuna scrive dizionari diversi (algorithm SIMPLE/PISO/PIMPLE, campi di
# turbolenza, termodinamica, dimensioni di p) e ognuna puo' essere rifiutata
# da OpenFOAM per un motivo suo. Il caso del wallDist mancante e' passato
# inosservato proprio perche' si provava il solo simpleFoam kOmegaSST.
SOLVER_MATRIX = [
    # Incomprimibili steady, tutti i modelli di turbolenza.
    ("simpleFoam", {"turbulence": "kOmegaSST"}),
    ("simpleFoam", {"turbulence": "kEpsilon"}),
    ("simpleFoam", {"turbulence": "realizableKE"}),
    ("simpleFoam", {"turbulence": "RNGkEpsilon"}),
    ("simpleFoam", {"turbulence": "SpalartAllmaras"}),
    ("simpleFoam", {"laminar": True}),
    # Incomprimibili transient: PISO e PIMPLE, laminari e turbolenti.
    ("pimpleFoam", {"laminar": True}),
    ("pimpleFoam", {"turbulence": "kOmegaSST"}),
    ("pimpleFoam", {"turbulence": "kEpsilon"}),
    ("pisoFoam", {"laminar": True}),
    ("pisoFoam", {"turbulence": "kOmegaSST"}),
    ("icoFoam", {"laminar": True}),
    # Comprimibili buoyant e non, con le termodinamiche e le wall function
    # "compressible::" che i solver rho*/buoyant* pretendono.
    ("buoyantSimpleFoam", {}),
    ("buoyantSimpleFoam", {"turbulence": "SpalartAllmaras"}),
    ("buoyantSimpleFoam", {"turbulence": "kEpsilon"}),
    ("buoyantSimpleFoam", {"laminar": True}),
    ("buoyantPimpleFoam", {}),
    ("rhoSimpleFoam", {}),
    ("rhoSimpleFoam", {"turbulence": "SpalartAllmaras"}),
    ("rhoSimpleFoam", {"turbulence": "kEpsilon"}),
    ("rhoSimpleFoam", {"laminar": True}),
    ("rhoPimpleFoam", {"laminar": True}),
    ("rhoPimpleFoam", {"turbulence": "kOmegaSST"}),
    ("rhoPimpleFoam", {"turbulence": "SpalartAllmaras"}),
]


@pytest.mark.parametrize(
    "solver, overrides",
    SOLVER_MATRIX,
    ids=[
        f"{solver}-{overrides.get('turbulence', 'laminar' if overrides.get('laminar') else 'default')}"
        for solver, overrides in SOLVER_MATRIX
    ],
)
def test_solver_accepts_the_generated_dictionaries(tmp_path, solver, overrides):
    config = CaseConfig(
        mesh=MeshSettings(cells=[8, 4, 4]),
        physics=PhysicsConfig(
            solver=solver, end_time=2, write_interval=2, **overrides
        ),
    )
    generate_case_files(tmp_path, config, {"solver": solver})

    run_foam(tmp_path, "blockMesh")
    log = run_foam(tmp_path, solver)
    assert "End" in log, f"{solver} non ha raggiunto End: il dict generato e' stato rifiutato"
