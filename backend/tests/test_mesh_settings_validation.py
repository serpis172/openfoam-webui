"""MeshSettings: errori di dominio bloccati in validazione, non in OpenFOAM."""

import os
import tempfile

os.environ.setdefault("DATA_ROOT", tempfile.mkdtemp())
os.environ.setdefault("REDIS_URL", "redis://localhost:6379/0")

import pytest
from app.models import MeshSettings
from pydantic import ValidationError


def test_defaults_are_valid():
    MeshSettings()
    MeshSettings(mesh_type="snappyHexMesh", stl_file="a.stl")


@pytest.mark.parametrize(
    "kwargs, message",
    [
        ({"cells": [0, 10, 10]}, "almeno 1 cella"),
        ({"cells": [10, 10]}, "3 componenti"),
        ({"domain_min": [0, 0]}, "3 componenti"),
        ({"domain_min": [0, 0, 0], "domain_max": [0, 1, 1]}, "maggiore di domain_min lungo x"),
        ({"domain_min": [0, 0, 0], "domain_max": [1, -1, 1]}, "maggiore di domain_min lungo y"),
    ],
)
def test_rejects_invalid_domain(kwargs, message):
    with pytest.raises(ValidationError, match=message):
        MeshSettings(**kwargs)


def test_snappy_location_outside_domain_rejected():
    with pytest.raises(ValidationError, match="location_in_mesh .* fuori dal dominio lungo x"):
        MeshSettings(
            mesh_type="snappyHexMesh",
            stl_file="a.stl",
            domain_min=[-1, -1, -1],
            domain_max=[5, 1, 1],
            location_in_mesh=[9, 0, 0],
        )


def test_location_ignored_for_blockmesh():
    MeshSettings(mesh_type="blockMesh", location_in_mesh=[99, 99, 99])


def test_2d_accepted_with_blockmesh():
    settings = MeshSettings(mesh_type="blockMesh", dimension="2d")

    assert settings.dimension == "2d"


@pytest.mark.parametrize("mesh_type", ["snappyHexMesh", "cfMesh"])
def test_2d_rejected_with_meshers_that_do_not_create_front_back(mesh_type):
    """snappyHexMesh e cfMesh non generano i patch front/back: prima la
    config passava e il solver falliva dopo, senza dire perche'."""
    with pytest.raises(ValidationError, match="supportata solo con mesh_type 'blockMesh'"):
        MeshSettings(mesh_type=mesh_type, dimension="2d", stl_file="a.stl")


def test_default_location_is_safe_not_the_origin():
    """Il default (0, 0, 0) cadeva dentro una geometria centrata
    nell'origine: snappyHexMesh produceva 0 celle anche per i casi creati
    via API o con un config.json scritto a mano. Il default e' ora lo stesso
    punto sicuro del wizard."""
    assert MeshSettings().location_in_mesh == [-0.8, -0.8, 0.8]


@pytest.mark.parametrize("shape", ["cylinder", "duct_circular_inlet"])
def test_shaped_domain_accepted_with_3d_blockmesh(shape):
    settings = MeshSettings(mesh_type="blockMesh", domain_shape=shape)
    assert settings.domain_shape == shape


@pytest.mark.parametrize(
    "kwargs",
    [
        {"mesh_type": "blockMesh", "dimension": "2d", "domain_shape": "cylinder"},
        {"mesh_type": "snappyHexMesh", "stl_file": "a.stl", "domain_shape": "cylinder"},
        {"mesh_type": "cfMesh", "stl_file": "a.stl", "domain_shape": "duct_circular_inlet"},
        {"mesh_type": "blockMesh", "domain_shape": "piramide"},
    ],
)
def test_shaped_domain_rejected_outside_3d_blockmesh(kwargs):
    with pytest.raises(ValidationError):
        MeshSettings(**kwargs)
