"""Parser dei file OpenFOAM usati dalla validazione.

Sono parser testuali: un falso negativo qui significa che l'endpoint
/validate dichiara valido un caso che OpenFOAM rifiutera'.
"""

from app.routers.validation import (
    extract_blockmesh_patch_names,
    extract_boundary_field_names,
    extract_polymesh_patch_names,
)

BLOCKMESH = """\
FoamFile { version 2.0; format ascii; class dictionary; object blockMeshDict; }

scale   1;

vertices ( (0 0 0) (1 0 0) (1 1 0) (0 1 0) (0 0 1) (1 0 1) (1 1 1) (0 1 1) );

blocks ( hex (0 1 2 3 4 5 6 7) (20 20 20) simpleGrading (1 1 1) );

boundary
(
    inlet
    {
        type patch;
        faces ((0 3 2 1));
    }
    outlet
    {
        type patch;
        faces ((4 5 6 7));
    }
    walls
    {
        type wall;
        faces
        (
            (0 1 5 4)
            (1 2 6 5)
            (2 3 7 6)
            (3 0 4 7)
        );
    }
);
"""

POLYMESH_BOUNDARY = """\
FoamFile { version 2.0; format ascii; class polyBoundaryMesh; object boundary; }

3
(
    inlet
    {
        type            patch;
        nFaces          400;
        startFace       7600;
    }
    outlet
    {
        type            patch;
        nFaces          400;
        startFace       8000;
    }
    walls
    {
        type            wall;
        inGroups        1(wall);
        nFaces          1200;
        startFace       8400;
    }
)
"""


def test_blockmesh_patch_names_ignore_inner_parentheses(tmp_path):
    path = tmp_path / "blockMeshDict"
    path.write_text(BLOCKMESH)

    assert extract_blockmesh_patch_names(path) == {"inlet", "outlet", "walls"}


def test_polymesh_boundary_names(tmp_path):
    path = tmp_path / "boundary"
    path.write_text(POLYMESH_BOUNDARY)

    assert extract_polymesh_patch_names(path) == {"inlet", "outlet", "walls"}


def test_boundary_field_names(tmp_path):
    path = tmp_path / "U"
    path.write_text(
        """\
dimensions [0 1 -1 0 0 0 0];

internalField uniform (0 0 0);

boundaryField
{
    inlet
    {
        type fixedValue;
        value uniform (10 0 0);
    }
    outlet
    {
        type zeroGradient;
    }
    walls
    {
        type noSlip;
    }
}
"""
    )

    assert extract_boundary_field_names(path) == {"inlet", "outlet", "walls"}
