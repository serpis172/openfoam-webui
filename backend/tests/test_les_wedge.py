"""LES/DES (simulationType LES) e mesh wedge assialsimmetrica."""

import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from pathlib import Path

import pytest
from app.foam_templates.dicts import assert_parses, generate_case_files
from app.models import BoundaryCondition, CaseConfig, MeshSettings, PhysicsConfig
from foamlib import FoamFile
from pydantic import ValidationError


def _gen(config):
    d = Path(tempfile.mkdtemp())
    generate_case_files(d, config, {"solver": config.physics.solver})
    return d


@pytest.mark.parametrize(
    "model,simulation_model,has_k,has_nu_tilda",
    [
        ("WALE", "WALE", False, False),
        ("Smagorinsky", "Smagorinsky", False, False),
        ("kOmegaSSTDES", "kOmegaSSTDES", True, False),
        ("SpalartAllmarasDES", "SpalartAllmarasDES", False, True),
        ("SpalartAllmaras", "SpalartAllmaras", False, True),
    ],
)
def test_les_des_turbulence_properties(model, simulation_model, has_k, has_nu_tilda):
    is_ras = model == "SpalartAllmaras"
    cfg = CaseConfig(physics=PhysicsConfig(solver="simpleFoam", turbulence=model))
    d = _gen(cfg)

    tp = (d / "constant/turbulenceProperties").read_text()
    if is_ras:
        assert "simulationType  RAS;" in tp
        assert "RASModel        SpalartAllmaras;" in tp
    else:
        assert "simulationType  LES;" in tp
        assert f"LESModel        {simulation_model};" in tp
        assert "RASModel" not in tp
    assert (d / "0/nut").exists()
    assert (d / "0/k").exists() is has_k
    assert (d / "0/omega").exists() is has_k
    assert (d / "0/nuTilda").exists() is has_nu_tilda
    for path in (d / "constant/turbulenceProperties", d / "0/nut"):
        assert_parses(path)


def test_invalid_turbulence_model_is_rejected():
    with pytest.raises(ValidationError):
        PhysicsConfig(turbulence="rm -rf")


def _wedge_config(**mesh_kw):
    mesh = MeshSettings(mesh_type="blockMesh", dimension="wedge", **mesh_kw)
    boundaries = [
        BoundaryCondition(name="inlet"),
        BoundaryCondition(name="outlet", U_type="zeroGradient", p_type="fixedValue"),
        BoundaryCondition(name="walls", patch_type="wall", U_type="noSlip"),
        BoundaryCondition(
            name="front",
            patch_type="wedge",
            U_type="wedge",
            p_type="wedge",
            k_type="wedge",
            omega_type="wedge",
        ),
        BoundaryCondition(
            name="back",
            patch_type="wedge",
            U_type="wedge",
            p_type="wedge",
            k_type="wedge",
            omega_type="wedge",
        ),
    ]
    return CaseConfig(mesh=mesh, boundaries=boundaries)


def test_wedge_blockmesh_and_fields():
    cfg = _wedge_config(cells=[20, 8, 20])
    d = _gen(cfg)
    assert_parses(d / "system/blockMeshDict")
    text = (d / "system/blockMeshDict").read_text()
    assert "hex (0 3 5 2 0 3 4 1) (20 8 1)" in text
    import re

    for name, kind in (
        ("front", "wedge"),
        ("back", "wedge"),
        ("inlet", "patch"),
        ("outlet", "patch"),
        ("walls", "wall"),
    ):
        assert re.search(rf"\n    {name}\n    \{{\n        type {kind};", text), name
    for path in (d / "system/blockMeshDict", d / "0/U", d / "0/p", d / "0/k", d / "0/omega"):
        assert_parses(path)
    u = FoamFile(d / "0/U")
    assert u["boundaryField"]["front"]["type"] == "wedge"
    assert u["boundaryField"]["back"]["type"] == "wedge"


def test_wedge_rejected_with_other_meshers_and_patches_available():
    with pytest.raises(ValidationError):
        MeshSettings(mesh_type="cfMesh", dimension="wedge")
    cfg = _wedge_config()
    assert "front" in cfg._available_patches()
    assert "back" in cfg._available_patches()
    cfg2 = CaseConfig(mesh=MeshSettings(mesh_type="blockMesh", dimension="wedge"))
    assert set(cfg2._available_patches()) == {"inlet", "outlet", "walls", "front", "back"}


@pytest.mark.parametrize("shape", ["cylinder", "duct_circular_inlet"])
def test_shaped_blockmesh_is_an_ogrid_of_five_blocks(shape):
    cfg = CaseConfig(mesh=MeshSettings(mesh_type="blockMesh", domain_shape=shape))
    d = _gen(cfg)
    path = d / "system/blockMeshDict"
    assert_parses(path)
    text = path.read_text()
    assert text.count("hex (") == 5
    assert "arc " in text if shape == "cylinder" else True
    for name in ("inlet", "outlet", "walls"):
        assert f"    {name}" in text
