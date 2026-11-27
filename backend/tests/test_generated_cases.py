"""Struttura dei casi generati per tutti i solver e i modelli supportati.

Questi test non richiedono OpenFOAM: verificano che ogni file generato sia
un dizionario sintatticamente bilanciato, che i campi richiesti dal solver
esistano e che foamlib riesca a rileggere i campi iniziali.
"""

import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from pathlib import Path

import pytest
from foamlib import FoamFieldFile
from pydantic import ValidationError

from app.models import ALLOWED_SOLVERS, CaseConfig, PhysicsConfig
from app.foam_templates.solver_info import (
    COMPRESSIBLE_SOLVERS,
    is_buoyant,
    solver_algorithm,
)
from app.routers.validation import check_braces, strip_comments
from app.templates_generator import generate_case_files

TURBULENCE_FIELDS = {
    "kOmegaSST": {"k", "omega", "nut"},
    "kEpsilon": {"k", "epsilon", "nut"},
    "SpalartAllmaras": {"nuTilda", "nut"},
}


def _generate(tmp_path: Path, **physics_kwargs) -> CaseConfig:
    config = CaseConfig(physics=PhysicsConfig(**physics_kwargs))
    generate_case_files(tmp_path, config, {"solver": config.physics.solver})
    return config


@pytest.mark.parametrize("solver", sorted(ALLOWED_SOLVERS))
def test_all_solvers_generate_balanced_dicts(tmp_path, solver):
    config = _generate(tmp_path, solver=solver)

    internal = {"case.json", "config.json"}
    generated = [p for p in tmp_path.rglob("*") if p.is_file() and p.name not in internal]
    assert generated, "nessun file generato"

    for path in generated:
        text = path.read_text()
        assert check_braces(strip_comments(text)) == [], (
            f"{path.relative_to(tmp_path)} ha parentesi sbilanciate"
        )

    control = (tmp_path / "system" / "controlDict").read_text()
    assert f"application     {solver};" in control
    assert (tmp_path / "0" / "U").exists()
    assert (tmp_path / "0" / "p").exists()

    # foamlib deve riuscire a rileggere i campi iniziali.
    for field in ("U", "p"):
        # accedere al campo forza il parsing del file con foamlib
        assert FoamFieldFile(tmp_path / "0" / field).internal_field is not None

    compressible = solver in COMPRESSIBLE_SOLVERS
    assert (tmp_path / "0" / "T").exists() == compressible
    assert (tmp_path / "constant" / "thermophysicalProperties").exists() == compressible

    if is_buoyant(solver):
        assert (tmp_path / "0" / "p_rgh").exists()
        assert (tmp_path / "0" / "alphat").exists()
        assert (tmp_path / "constant" / "g").exists()
        assert "heRhoThermo" in (tmp_path / "constant" / "thermophysicalProperties").read_text()
    else:
        assert not (tmp_path / "0" / "p_rgh").exists()
        if compressible:
            assert (tmp_path / "0" / "alphat").exists()
            assert "hePsiThermo" in (tmp_path / "constant" / "thermophysicalProperties").read_text()


@pytest.mark.parametrize("algorithm,expected", [
    ("simpleFoam", "SIMPLE"),
    ("rhoSimpleFoam", "SIMPLE"),
    ("buoyantSimpleFoam", "SIMPLE"),
    ("pimpleFoam", "PIMPLE"),
    ("rhoPimpleFoam", "PIMPLE"),
    ("pisoFoam", "PISO"),
    ("icoFoam", "PISO"),
])
def test_solver_algorithm_matches_solver_family(algorithm, expected):
    assert solver_algorithm(algorithm) == expected


def test_piso_solver_gets_piso_block(tmp_path):
    _generate(tmp_path, solver="pisoFoam")
    solution = (tmp_path / "system" / "fvSolution").read_text()
    assert "PISO" in solution
    assert "PIMPLE" not in solution
    assert "nCorrectors" in solution


def test_unsupported_solvers_are_rejected():
    with pytest.raises(ValidationError):
        PhysicsConfig(solver="interFoam")


def test_compressible_solvers_require_air():
    with pytest.raises(ValidationError):
        PhysicsConfig(solver="rhoSimpleFoam", fluid="water")
    # l'incomprimibile resta libero di usare acqua/olio
    assert PhysicsConfig(solver="simpleFoam", fluid="water").fluid == "water"


@pytest.mark.parametrize("model,expected", sorted(TURBULENCE_FIELDS.items()))
def test_turbulence_model_field_set(tmp_path, model, expected):
    _generate(tmp_path, solver="simpleFoam", turbulence=model)
    fields = {p.name for p in (tmp_path / "0").iterdir()}
    assert expected <= fields, f"{model}: campi mancanti {expected - fields}"

    for field in expected:
        assert FoamFieldFile(tmp_path / "0" / field).internal_field is not None
