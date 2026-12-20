"""Matrice solver x mesher: ogni file generato deve essere un dizionario
OpenFOAM sintatticamente valido (riletto col parser di foamlib), e i bug
trovati in audit devono restare corretti."""

import json
import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

from pathlib import Path

import pytest
from app.foam_templates.dicts import FoamGenerationError, assert_parses, generate_case_files
from app.models import (
    BoundaryCondition,
    CaseConfig,
    FunctionObject,
    MeshSettings,
    PhysicsConfig,
    RefinementBox,
    RefinementDistance,
    RunSettings,
)
from foamlib import FoamFile
from pydantic import ValidationError

SOLVERS = [
    "simpleFoam",
    "pimpleFoam",
    "pisoFoam",
    "icoFoam",
    "rhoSimpleFoam",
    "rhoPimpleFoam",
    "buoyantSimpleFoam",
    "buoyantPimpleFoam",
    "interFoam",
]


def _gen(solver="simpleFoam", **kw):
    d = Path(tempfile.mkdtemp())
    cfg = CaseConfig(physics=PhysicsConfig(solver=solver), **kw)
    generate_case_files(d, cfg, {"solver": solver})
    return d


@pytest.mark.parametrize("solver", SOLVERS)
@pytest.mark.parametrize("mesh_type", ["blockMesh", "snappyHexMesh"])
def test_every_generated_dict_parses(solver, mesh_type):
    mesh = MeshSettings(
        mesh_type=mesh_type,
        stl_file="car.stl" if mesh_type == "snappyHexMesh" else "",
        location_in_mesh=[3, 0.5, 0.5],
        layers=3,
        refinement_distances=[RefinementDistance(distance=0.1, level=3)],
        refinement_boxes=[RefinementBox(name="wake", min=[1, 0, 0], max=[2, 1, 1], level=2)],
    )
    kw = {"mesh": mesh}
    if mesh_type == "snappyHexMesh":
        kw["boundaries"] = [
            BoundaryCondition(name="inlet"),
            BoundaryCondition(name="outlet"),
            BoundaryCondition(name="walls", patch_type="wall", U_type="noSlip"),
            BoundaryCondition(name="car", patch_type="wall", U_type="noSlip"),
        ]
    d = _gen(solver, **kw)
    for f in d.rglob("*"):
        if f.is_file() and f.suffix == "" and f.name != "g":
            assert_parses(f)


@pytest.mark.parametrize(
    "solver", ["rhoSimpleFoam", "buoyantSimpleFoam", "buoyantPimpleFoam", "rhoPimpleFoam"]
)
def test_compressible_schemes_define_stress_term(solver):
    # senza questo termine il solver si ferma: "keyword ... is undefined"
    text = (_gen(solver) / "system/fvSchemes").read_text()
    assert "div(((rho*nuEff)*dev2(T(grad(U)))))" in text


def test_incompressible_schemes_keep_nu_term():
    text = (_gen("simpleFoam") / "system/fvSchemes").read_text()
    assert "div((nuEff*dev2(T(grad(U)))))" in text
    assert "rho*nuEff" not in text


def test_distance_refinement_region_uses_surface_name():
    d = _gen(
        mesh=MeshSettings(
            mesh_type="snappyHexMesh",
            stl_file="car.stl",
            location_in_mesh=[3, 0.5, 0.5],
            refinement_distances=[RefinementDistance(distance=0.1, level=3)],
        ),
        boundaries=[BoundaryCondition(name="car", patch_type="wall", U_type="noSlip")],
    )
    regions = FoamFile(d / "system/snappyHexMeshDict")["castellatedMeshControls"][
        "refinementRegions"
    ]
    assert "car" in regions and "geometry" not in regions


def test_layers_use_user_first_layer_thickness():
    d = _gen(
        mesh=MeshSettings(
            mesh_type="snappyHexMesh",
            stl_file="car.stl",
            location_in_mesh=[3, 0.5, 0.5],
            layers=3,
            first_layer_thickness=0.0005,
        ),
        boundaries=[BoundaryCondition(name="car", patch_type="wall", U_type="noSlip")],
    )
    ctl = FoamFile(d / "system/snappyHexMeshDict")["addLayersControls"]
    assert ctl["relativeSizes"] is False
    assert ctl["firstLayerThickness"] == 0.0005


@pytest.mark.parametrize(
    "bad",
    [
        {"name": "x;}\n#codeStream{"},
        {"name": "ok", "patches": ["walls);\n#codeStream"]},
        {"name": "ok", "fields": ["p U"]},
        {"name": "ok", "type": "codedFunctionObject"},
    ],
)
def test_function_object_injection_rejected(bad):
    with pytest.raises(ValidationError):
        FunctionObject(**bad)


def test_gpu_executor_writes_ogl_config():
    d = _gen(run=RunSettings(gpu_executor="cuda"))
    assert 'libs            ("libOGL.so");' in (d / "system/controlDict").read_text()
    p = FoamFile(d / "system/fvSolution")["solvers"]["p"]
    assert p["solver"] == "GKOCG" and p["executor"] == "cuda"


def test_default_is_plain_openfoam():
    d = _gen()
    assert "OGL" not in (d / "system/controlDict").read_text()
    assert FoamFile(d / "system/fvSolution")["solvers"]["p"]["solver"] == "GAMG"


def test_invalid_gpu_executor_rejected():
    with pytest.raises(ValidationError):
        RunSettings(gpu_executor="rm -rf")


def test_interfoam_generates_valid_dicts():
    d = _gen("interFoam")
    assert (d / "constant/transportProperties").exists()
    assert (d / "constant/g").exists()
    assert (d / "0/alpha.water").exists()
    assert (d / "system/setFieldsDict").exists()
    for f in d.rglob("*"):
        if f.is_file() and f.suffix == "" and f.name != "g":
            assert_parses(f)


def test_interfoam_invalid_params_rejected():
    with pytest.raises(ValidationError):
        PhysicsConfig(solver="interFoam", rho2=0)
    with pytest.raises(ValidationError):
        PhysicsConfig(solver="interFoam", surface_tension=-1)
    with pytest.raises(ValidationError):
        PhysicsConfig(solver="interFoam", initial_alpha=1.5)


def test_cfmesh_generates_meshdict_and_not_snappy():
    mesh = MeshSettings(
        mesh_type="cfMesh",
        stl_file="box.stl",
        max_cell_size=0.2,
        surface_refinement=2,
        layers=2,
        refinement_boxes=[RefinementBox(name="wake", min=[0, 0, 0], max=[1, 1, 1], level=1)],
    )
    d = _gen(mesh=mesh)
    mesh_dict = d / "system/meshDict"
    assert mesh_dict.exists()
    assert not (d / "system/snappyHexMeshDict").exists()

    parsed = FoamFile(mesh_dict)
    # cfMesh risolve surfaceFile dalla radice del caso, non da constant/triSurface.
    assert 'surfaceFile "constant/triSurface/box.stl";' in mesh_dict.read_text()
    assert parsed["maxCellSize"] == pytest.approx(0.2)
    assert parsed["boundaryCellSize"] == pytest.approx(0.05)
    assert parsed["boundaryLayers"]["nLayers"] == 2
    assert parsed["objectRefinements"]["wake"]["cellSize"] == pytest.approx(0.1)


def test_unknown_mesh_type_rejected():
    with pytest.raises(ValidationError):
        MeshSettings(mesh_type="foamyMesh")


def test_cfmesh_counts_its_surface_as_available_patch():
    cfg = CaseConfig(mesh=MeshSettings(mesh_type="cfMesh", stl_file="box.stl"))
    assert "box" in cfg._available_patches()


def test_assert_parses_flags_broken_file(tmp_path):
    f = tmp_path / "bad"
    f.write_text("FoamFile { version 2.0; ")
    with pytest.raises(FoamGenerationError):
        assert_parses(f)


def test_solver_comes_from_config_not_from_stale_case_meta():
    """Il solver che conta e' ``physics.solver``, non quello che case.json
    porta dalla creazione. Prima un caso creato simpleFoam e passato a
    buoyantSimpleFoam nel wizard generava transportProperties e nessun
    blocco p_rgh, mentre il worker lanciava buoyantSimpleFoam: solver
    morto all'avvio con "keyword p_rgh is undefined"."""
    d = Path(tempfile.mkdtemp())
    cfg = CaseConfig(physics=PhysicsConfig(solver="buoyantSimpleFoam"))

    generate_case_files(d, cfg, {"solver": "simpleFoam", "id": "x" * 12})

    assert "application     buoyantSimpleFoam;" in (d / "system/controlDict").read_text()
    assert "p_rgh" in FoamFile(d / "system/fvSolution")["solvers"]
    assert (d / "constant/thermophysicalProperties").exists()
    assert not (d / "constant/transportProperties").exists()
    assert (d / "0/T").exists()
    # i metadati seguono la configurazione: la UI non mostra il solver vecchio
    assert json.loads((d / "case.json").read_text())["solver"] == "buoyantSimpleFoam"
