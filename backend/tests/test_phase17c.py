"""Fase C: contratto patch_rules in /api/meta e parità con _available_patches."""

import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest
from app.main import app
from app.models import CaseConfig
from fastapi.testclient import TestClient

client = TestClient(app)

MATRIX = [
    ({"mesh": {"mesh_type": "blockMesh"}}, ["inlet", "outlet", "walls"]),
    (
        {"mesh": {"mesh_type": "blockMesh", "dimension": "2d"}},
        ["back", "front", "inlet", "outlet", "walls"],
    ),
    (
        {"mesh": {"mesh_type": "blockMesh", "dimension": "wedge"}},
        ["back", "front", "inlet", "outlet", "walls"],
    ),
    (
        {"mesh": {"mesh_type": "snappyHexMesh", "stl_file": "car.stl"}},
        ["car", "inlet", "outlet", "walls"],
    ),
    (
        {"mesh": {"mesh_type": "cfMesh", "cfmesh_domain": "internal", "stl_file": "car.stl"}},
        ["car", "inlet", "outlet", "walls"],
    ),
    (
        {"mesh": {"mesh_type": "cfMesh", "cfmesh_domain": "external", "stl_file": "car.stl"}},
        ["inlet", "outlet", "walls"],
    ),
]


def test_meta_espone_patch_rules_e_parita_con_available_patches():
    meta = client.get("/api/meta").json()
    rules = meta["patch_rules"]
    assert sorted(rules["base"]) == ["inlet", "outlet", "walls"]
    assert sorted(rules["two_d"]) == ["back", "front"]
    assert sorted(rules["stl_meshers"]) == ["cfMesh", "snappyHexMesh"]

    for cfg, expected in MATRIX:
        assert CaseConfig(**cfg)._available_patches() == expected


@pytest.mark.parametrize("dimension", ["2d", "wedge"])
def test_dimensioni_2d_richiedono_blockmesh(dimension):
    with pytest.raises(ValueError):
        CaseConfig(mesh={"mesh_type": "snappyHexMesh", "dimension": dimension})
