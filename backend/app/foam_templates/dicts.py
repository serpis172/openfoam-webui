"""Generatori dei dizionari OpenFOAM di system/ e constant/ (ex
templates_generator.py, ROADMAP 1.1).

Garanzie, in ordine di importanza:
1. ogni valore interpolato e' un numero tipizzato da pydantic o una stringa
   che ha superato una regex/whitelist in ``app/models.py`` (vedi
   BoundaryCondition, FunctionObject): nessuna stringa libera arriva a un
   dict;
2. dopo la scrittura ogni file viene riletto con il parser di foamlib
   (``assert_parses``): un dict sintatticamente rotto fa fallire il salvataggio
   con un errore chiaro, non il solver ore dopo.
I campi 0/* stanno in ``fields.py`` (foamlib nativo).
"""

import json
import math
from pathlib import Path

from foamlib import FoamFile

from app.cfmesh_domain import build_external_domain, domain_path
from app.foam_templates.fields import (
    write_alpha,
    write_alphat,
    write_g,
    write_nut,
    write_p,
    write_T,
    write_turbulence_fields,
    write_U,
)
from app.foam_templates.solver_info import (
    STEADY_STATE_SOLVERS,
    is_buoyant,
    is_compressible,
    is_multiphase,
    solver_algorithm,
)
from app.fsutil import write_text_atomic
from app.models import DES_TURBULENCE_MODELS, LES_TURBULENCE_MODELS, CaseConfig


class FoamGenerationError(RuntimeError):
    """Un file generato non e' un dizionario OpenFOAM valido."""


def assert_parses(path: Path) -> None:
    try:
        list(FoamFile(path).keys())
    except Exception as exc:
        raise FoamGenerationError(f"{path.name} generato non valido: {exc}") from exc


def foam_vector(values) -> str:
    return "(" + " ".join(str(v) for v in values) + ")"


def foam_header(class_name: str, object_name: str, location: str) -> str:
    """Blocco FoamFile obbligatorio in testa a ogni file che OpenFOAM
    legge o scrive. Non e' un commento decorativo: IOobject::readHeader
    pretende "FoamFile" come primo token del file, e senza whitelist di
    questa forma un blockMesh/simpleFoam/checkMesh rifiuta il file con un
    FatalIOError - non un warning, un errore bloccante. Vedi la guida
    ufficiale OpenFOAM, sezione "Basic input/output file format"."""
    return f"""FoamFile
{{
    version     2.0;
    format      ascii;
    class       {class_name};
    location    "{location}";
    object      {object_name};
}}
// * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * //

"""


def write_file(path: Path, content: str, class_name: str | None = None):
    """class_name=None per file che non sono dict OpenFOAM (case.json,
    config.json - metadati interni, non letti da OpenFOAM). Quando
    class_name e' dato, antepone il FoamFile header obbligatorio;
    object/location si derivano dal path stesso, non serve ripeterli
    a ogni chiamata."""
    path.parent.mkdir(parents=True, exist_ok=True)

    if class_name is not None:
        header = foam_header(class_name, path.name, path.parent.name)
        content = header + content

    # case.json/config.json sono letti da altre richieste mentre questa
    # gira: una scrittura non atomica puo' far leggere JSON troncato.
    write_text_atomic(path, content)

    if class_name is not None:
        assert_parses(path)


def generate_case_files(case_dir: Path, config: CaseConfig, meta: dict):
    # Il solver che conta e' quello della configurazione, non quello che
    # case.json si porta dietro dalla creazione: worker/tasks.py esegue
    # config["physics"]["solver"] e foam_templates/fields.py scrive 0/*
    # con lo stesso valore. Leggendo meta["solver"] (scritto una volta
    # sola, alla creazione) un caso passato nel wizard da simpleFoam a
    # buoyantSimpleFoam otteneva i dizionari del solver vecchio -
    # transportProperties al posto di thermophysicalProperties, nessun
    # blocco p_rgh, nessun 0/T - mentre il worker lanciava quello nuovo:
    # il solver si fermava all'avvio. case.json viene riallineato qui,
    # cosi' i metadati (e la UI che li mostra) non mentono sul solver.
    solver = config.physics.solver
    meta = {**meta, "solver": solver}

    write_file(case_dir / "case.json", json.dumps(meta, indent=2))
    write_file(case_dir / "config.json", config.model_dump_json(indent=2))

    generate_control_dict(case_dir, config, solver)
    generate_fv_schemes(case_dir, solver)
    generate_fv_solution(case_dir, solver, config.run.gpu_executor)
    generate_decompose_par_dict(case_dir, config)
    generate_block_mesh_dict(case_dir, config)

    if config.mesh.mesh_type == "snappyHexMesh" and config.mesh.stl_file:
        generate_snappy_hex_mesh_dict(case_dir, config)

    if config.mesh.mesh_type == "cfMesh" and config.mesh.stl_file:
        generate_cfmesh_dict(case_dir, config)
        if config.mesh.cfmesh_domain == "external":
            # Il dominio box+oggetto e' un file derivato (non un upload): si
            # ricostruisce a ogni salvataggio, cosi' cambiare la geometria o
            # il dominio aggiorna davvero quello che cfMesh legge.
            try:
                build_external_domain(
                    case_dir,
                    config.mesh.stl_file,
                    config.mesh.domain_min,
                    config.mesh.domain_max,
                )
            except FileNotFoundError:
                # Geometria non ancora caricata: il worker rifiuta il job con
                # un messaggio che dice cosa manca (check_mesh_inputs).
                pass

    if is_compressible(solver):
        # thermophysicalProperties sostituisce transportProperties per i
        # solver compressibili: nu costante non esiste più, la
        # viscosità viene dal modello termodinamico.
        generate_thermophysical_properties(case_dir, config)
    else:
        generate_transport_properties(case_dir, config)

    generate_turbulence_properties(case_dir, config)

    write_U(case_dir, config)
    write_p(case_dir, config)

    if is_buoyant(solver):
        write_g(case_dir, config)
        write_T(case_dir, config)
        if not config.physics.laminar:
            write_alphat(case_dir, config)

    if is_multiphase(solver):
        write_g(case_dir, config)
        write_alpha(case_dir, config)
        generate_set_fields_dict(case_dir, config)

    if not config.physics.laminar:
        write_turbulence_fields(case_dir, config)
        write_nut(case_dir, config)


def generate_control_dict(case_dir: Path, config: CaseConfig, solver: str):
    functions = []

    for fo in config.function_objects:
        if fo.type == "forces":
            functions.append(f"""    {fo.name}
    {{
        type            forces;
        libs            ("libforces.so");
        writeControl    timeStep;
        writeInterval   1;
        patches         ({" ".join(fo.patches)});
        rho             rhoInf;
        rhoInf          {fo.rho};
        CofR            {foam_vector(fo.origin)};
    }}""")

        if fo.type == "probes":
            probe_locations = "\n        ".join(foam_vector(p) for p in fo.probe_locations)
            functions.append(f"""    {fo.name}
    {{
        type            probes;
        libs            ("libsampling.so");
        writeControl    timeStep;
        writeInterval   1;
        fields          ({" ".join(fo.fields)});
        probeLocations
        (
            {probe_locations}
        );
    }}""")

        if fo.type == "wallHeatFlux":
            functions.append(f"""    {fo.name}
    {{
        type            wallHeatFlux;
        libs            ("libfieldFunctionObjects.so");
        patches         ({" ".join(fo.patches)});
        writeControl    timeStep;
        writeInterval   1;
    }}""")

    functions_block = "\n".join(functions)

    gpu_libs = 'libs            ("libOGL.so");\n\n' if config.run.gpu_executor != "none" else ""
    adjust_block = (
        "\nadjustTimeStep  yes;\n\nmaxCo           1;\nmaxAlphaCo      1;\nmaxDeltaT       1;\n"
        if is_multiphase(solver)
        else ""
    )

    content = f"""application     {solver};

{gpu_libs}
startFrom       latestTime;
startTime       0;

stopAt          endTime;
endTime         {config.physics.end_time};

deltaT          {config.physics.delta_t};
{adjust_block}
writeControl    timeStep;
writeInterval   {config.physics.write_interval};

purgeWrite      0;

writeFormat     ascii;
writePrecision  8;
writeCompression off;

timeFormat      general;
timePrecision   6;

runTimeModifiable true;

functions
{{
{functions_block}
}}
"""

    write_file(case_dir / "system/controlDict", content, "dictionary")


def generate_fv_schemes(case_dir: Path, solver: str):
    if is_multiphase(solver):
        content = """ddtSchemes
{
    default         Euler;
}

gradSchemes
{
    default         Gauss linear;
}

divSchemes
{
    div(rhoPhi,U)   Gauss linearUpwind grad(U);
    div(phi,alpha)  Gauss vanLeer;
    div(phirb,alpha) Gauss linear;
    div(phi,k)      bounded Gauss upwind;
    div(phi,omega)  bounded Gauss upwind;
    div(((rho*nuEff)*dev2(T(grad(U))))) Gauss linear;
}

laplacianSchemes
{
    default         Gauss linear corrected;
}

interpolationSchemes
{
    default         linear;
}

wallDist
{
    method          meshWave;
}

snGradSchemes
{
    default         corrected;
}
"""
        write_file(case_dir / "system/fvSchemes", content, "dictionary")
        return

    ddt_scheme = "steadyState" if solver in STEADY_STATE_SOLVERS else "Euler"
    compressible = is_compressible(solver)

    energy_div = (
        "    div(phi,h)      bounded Gauss upwind;\n"
        "    div(phi,e)      bounded Gauss upwind;\n"
        "    div(phi,K)      bounded Gauss upwind;\n"
        "    div(phiv,p)     bounded Gauss upwind;\n"
        "    div(((rho*nuEff)*dev2(T(grad(U))))) Gauss linear;\n"
        if compressible
        else ""
    )
    energy_laplacian = "    laplacian(alphaEff,h) Gauss linear corrected;\n" if compressible else ""

    content = f"""ddtSchemes
{{
    default         {ddt_scheme};
}}

gradSchemes
{{
    default         Gauss linear;
}}

divSchemes
{{
    default         none;
    div(phi,U)      bounded Gauss linearUpwind grad(U);
    div(phi,k)      bounded Gauss upwind;
    div(phi,omega)  bounded Gauss upwind;
    div(phi,epsilon) bounded Gauss upwind;
    div(phi,nuTilda) bounded Gauss upwind;
{energy_div}    div((nuEff*dev2(T(grad(U))))) Gauss linear;
}}

laplacianSchemes
{{
    default         Gauss linear corrected;
{energy_laplacian}}}

interpolationSchemes
{{
    default         linear;
}}

wallDist
{{
    method          meshWave;
}}

snGradSchemes
{{
    default         corrected;
}}
"""

    write_file(case_dir / "system/fvSchemes", content, "dictionary")


def generate_fv_solution(case_dir: Path, solver: str, gpu_executor: str = "none"):
    if is_multiphase(solver):
        content = """solvers
{
    "alpha.water.*"
    {
        nAlphaCorr      2;
        nAlphaSubCycles 1;
        cAlpha          1;

        MULESCorr       yes;
        nLimiterIter    5;

        solver          smoothSolver;
        smoother        symGaussSeidel;
        tolerance       1e-8;
        relTol          0;
    }

    "pcorr.*"
    {
        solver          PCG;
        preconditioner  DIC;
        tolerance       1e-5;
        relTol          0;
    }

    p_rgh
    {
        solver          PCG;
        preconditioner  DIC;
        tolerance       1e-7;
        relTol          0.05;
    }

    p_rghFinal
    {
        $p_rgh;
        relTol          0;
    }

    "(U|k|omega|epsilon).*"
    {
        solver          smoothSolver;
        smoother        symGaussSeidel;
        tolerance       1e-06;
        relTol          0;
        minIter         1;
    }
}

PIMPLE
{
    momentumPredictor   no;
    nOuterCorrectors    1;
    nCorrectors         3;
    nNonOrthogonalCorrectors 0;
}

relaxationFactors
{
    equations
    {
        ".*" 1;
    }
}
"""
        write_file(case_dir / "system/fvSolution", content, "dictionary")
        return

    algorithm = solver_algorithm(solver)
    buoyant = is_buoyant(solver)
    compressible = is_compressible(solver)

    # ponytail: i solver buoyant risolvono p_rgh (pressione meno il
    # contributo idrostatico rho*g*h), non p direttamente - e' lo
    # standard OpenFOAM (vedi tutorial buoyantSimpleFoam/hotRoom), non
    # una scelta arbitraria. Senza questo blocco il solver non troverebbe
    # il solver lineare per la sua variabile di pressione e si fermerebbe
    # al primo timestep.
    pressure_field_name = "p_rgh" if buoyant else "p"
    # OGL (OpenFOAM Ginkgo Layer, github.com/hpsim/OGL): GKOCG sostituisce
    # PCG/GAMG per matrici simmetriche (pressione); executor sceglie omp/cuda/hip.
    if gpu_executor != "none":
        pressure_body = f"""        solver          GKOCG;
        preconditioner  none;
        executor        {gpu_executor};
        tolerance       1e-7;
        relTol          0.01;"""
    else:
        pressure_body = """        solver          GAMG;
        smoother        DICGaussSeidel;
        tolerance       1e-7;
        relTol          0.01;"""
    pressure_block = f"""    {pressure_field_name}
    {{
{pressure_body}
    }}
"""
    if buoyant and algorithm == "PIMPLE":
        pressure_block += f"""    {pressure_field_name}Final
    {{
        $p_rgh;
        tolerance       1e-8;
        relTol          0;
    }}
"""

    energy_block = ""
    if compressible:
        energy_block = """    "(h|e)"
    {
        solver          smoothSolver;
        smoother        GaussSeidel;
        tolerance       1e-8;
        relTol          0.01;
    }

    rho
    {
        solver          diagonal;
    }
"""

    residual_energy = '        "(h|e)"        1e-6;\n' if compressible else ""
    relax_energy = "        h               0.7;\n" if compressible else ""

    algorithm_extra = "\n    consistent      no;" if buoyant else ""

    content = f"""solvers
{{
{pressure_block}
    U
    {{
        solver          smoothSolver;
        smoother        GaussSeidel;
        tolerance       1e-8;
        relTol          0;
    }}

    "(k|omega|epsilon|nuTilda)"
    {{
        solver          smoothSolver;
        smoother        GaussSeidel;
        tolerance       1e-8;
        relTol          0;
    }}
{energy_block}}}

{algorithm}
{{
    nNonOrthogonalCorrectors 0;
    pRefCell        0;
    pRefValue       0;{algorithm_extra}

    residualControl
    {{
        {pressure_field_name}               1e-5;
        U               1e-5;
        "(k|omega|epsilon|nuTilda)" 1e-5;
{residual_energy}    }}
}}

relaxationFactors
{{
    fields
    {{
        {pressure_field_name}               0.3;
    }}
    equations
    {{
        U               0.7;
        k               0.7;
        omega           0.7;
        epsilon         0.7;
{relax_energy}    }}
}}
"""

    write_file(case_dir / "system/fvSolution", content, "dictionary")


def generate_decompose_par_dict(case_dir: Path, config: CaseConfig):
    n = max(1, int(config.mesh.processors))

    content = f"""numberOfSubdomains {n};

method          scotch;

distributed     no;

roots           ( );
"""

    write_file(case_dir / "system/decomposeParDict", content, "dictionary")


def generate_block_mesh_dict(case_dir: Path, config: CaseConfig):
    xmin, ymin, zmin = config.mesh.domain_min
    xmax, ymax, zmax = config.mesh.domain_max
    nx, ny, nz = config.mesh.cells

    if config.mesh.dimension == "wedge":
        # Settore assialsimmetrico di 5 gradi attorno all'asse x (come i
        # tutorial wedge di OpenFOAM): 6 vertici unici, i due vertici
        # sull'asse sono ripetuti nella hex. Le facce front/back hanno tipo
        # wedge e devono essere definite wedge anche nelle BC; inlet/outlet
        # sono i piani x=xmin/x=xmax, walls la superficie cilindrica esterna.
        radius = max(abs(ymin), abs(ymax), abs(zmin), abs(zmax), 1e-6)
        half = math.radians(2.5)
        cy = radius * math.cos(half)
        cz = radius * math.sin(half)
        wedge_vertices = [
            (xmin, 0.0, 0.0),
            (xmin, cy, cz),
            (xmin, cy, -cz),
            (xmax, 0.0, 0.0),
            (xmax, cy, cz),
            (xmax, cy, -cz),
        ]
        vlines = "\n".join(f"    ({x:.8g} {y:.8g} {z:.8g})" for x, y, z in wedge_vertices)
        content = f"""convertToMeters 1;

vertices
(
{vlines}
);

blocks
(
    hex (0 3 5 2 0 3 4 1) ({nx} {max(1, ny)} 1) simpleGrading (1 1 1)
);

edges
(
);

boundary
(
    inlet
    {{
        type patch;
        faces
        (
            (0 1 2 0)
        );
    }}

    outlet
    {{
        type patch;
        faces
        (
            (3 5 4 3)
        );
    }}

    walls
    {{
        type wall;
        faces
        (
            (1 4 5 2)
        );
    }}

    front
    {{
        type wedge;
        faces
        (
            (0 3 4 1)
        );
    }}

    back
    {{
        type wedge;
        faces
        (
            (0 2 5 3)
        );
    }}
);

mergePatchPairs
(
);
"""
        write_file(case_dir / "system/blockMeshDict", content, "dictionary")
        return

    if config.mesh.domain_shape in ("cylinder", "duct_circular_inlet"):
        generate_shaped_block_mesh_dict(case_dir, config)
        return

    vertices = [
        (xmin, ymin, zmin),
        (xmax, ymin, zmin),
        (xmax, ymax, zmin),
        (xmin, ymax, zmin),
        (xmin, ymin, zmax),
        (xmax, ymin, zmax),
        (xmax, ymax, zmax),
        (xmin, ymax, zmax),
    ]

    vertex_lines = "\n".join(f"    ({x} {y} {z})" for x, y, z in vertices)

    # Caso 2D: le due facce lungo z (una cella di spessore) diventano i
    # patch `front`/`back` di tipo empty, e NON fanno parte di `walls`.
    # Senza questo, un caso pensato 2D veniva risolto come 3D con una sola
    # cella di spessore, e le boundary condition di tipo `empty` non
    # trovavano nessun patch su cui applicarsi.
    if config.mesh.dimension == "2d":
        side_walls = "(0 1 5 4)\n            (2 3 7 6)"
        face_patches = """

    front
    {
        type empty;
        faces
        (
            (0 3 2 1)
        );
    }

    back
    {
        type empty;
        faces
        (
            (4 5 6 7)
        );
    }"""
    else:
        side_walls = (
            "(0 1 5 4)\n            (2 3 7 6)\n            (0 3 2 1)\n            (4 5 6 7)"
        )
        face_patches = ""

    # Caso 2D: un solo strato di celle lungo z (lo spessore e' zmax-zmin).
    nz_effective = 1 if config.mesh.dimension == "2d" else nz

    content = f"""convertToMeters 1;

vertices
(
{vertex_lines}
);

blocks
(
    hex (0 1 2 3 4 5 6 7) ({nx} {ny} {nz_effective}) simpleGrading (1 1 1)
);

edges
(
);

boundary
(
    inlet
    {{
        type patch;
        faces
        (
            (0 4 7 3)
        );
    }}

    outlet
    {{
        type patch;
        faces
        (
            (1 2 6 5)
        );
    }}

    walls
    {{
        type wall;
        faces
        (
            {side_walls}
        );
    }}{face_patches}
);

mergePatchPairs
(
);
"""

    write_file(case_dir / "system/blockMeshDict", content, "dictionary")


def generate_shaped_block_mesh_dict(case_dir: Path, config: CaseConfig):
    """blockMesh con O-grid a 5 blocchi per cilindro e condotto circolare.

    La sezione (y,z) e' un O-grid: un blocco centrale a rombo e quattro
    blocchi esterni. Per il cilindro entrambe le estremita' sono cerchi
    (edge `arc`); per il condotto l'ingresso (xmin) e' circolare e l'uscita
    (xmax) e' il rettangolo del dominio (pareti dritte). Patch: inlet,
    outlet, walls.
    """
    xmin, ymin, zmin = config.mesh.domain_min
    xmax, ymax, zmax = config.mesh.domain_max
    nx, ny, nz = config.mesh.cells
    cy, cz = (ymin + ymax) / 2.0, (zmin + zmax) / 2.0
    ry, rz = (ymax - ymin) / 2.0, (zmax - zmin) / 2.0
    radius = min(abs(ry), abs(rz))
    if radius <= 0:
        raise ValueError("Dominio non valido: raggio della sezione nullo")
    inner = radius * 0.45
    diag = radius * math.sqrt(0.5)

    # sezione xmin (indici 0-7) e xmax (indici 8-15), in senso antiorario
    # nel piano (y,z): inner E,N,W,S poi outer a 45, 135, 225, 315 gradi.
    plane0 = [
        (xmin, cy + inner, cz),
        (xmin, cy, cz + inner),
        (xmin, cy - inner, cz),
        (xmin, cy, cz - inner),
        (xmin, cy + diag, cz + diag),
        (xmin, cy - diag, cz + diag),
        (xmin, cy - diag, cz - diag),
        (xmin, cy + diag, cz - diag),
    ]
    if config.mesh.domain_shape == "cylinder":
        outer_out = [
            (xmax, cy + diag, cz + diag),
            (xmax, cy - diag, cz + diag),
            (xmax, cy - diag, cz - diag),
            (xmax, cy + diag, cz - diag),
        ]
    else:
        # uscita rettangolare: i quattro vertici esterni sono gli angoli
        outer_out = [
            (xmax, cy + ry, cz + rz),
            (xmax, cy - ry, cz + rz),
            (xmax, cy - ry, cz - rz),
            (xmax, cy + ry, cz - rz),
        ]
    plane1 = [
        (xmax, cy + inner, cz),
        (xmax, cy, cz + inner),
        (xmax, cy - inner, cz),
        (xmax, cy, cz - inner),
        *outer_out,
    ]
    vertices = plane0 + plane1
    vertex_lines = "\n".join(f"    ({x:.9g} {y:.9g} {z:.9g})" for x, y, z in vertices)

    nb_y = max(1, ny // 2)
    nb_z = max(1, nz // 2)
    cells = f"({nx} {nb_y} {nb_z})"
    blocks = "\n".join(
        [
            f"    hex (0 1 2 3 8 9 10 11) {cells} simpleGrading (1 1 1)",
            f"    hex (0 4 5 1 8 12 13 9) {cells} simpleGrading (1 1 1)",
            f"    hex (1 5 6 2 9 13 14 10) {cells} simpleGrading (1 1 1)",
            f"    hex (2 6 7 3 10 14 15 11) {cells} simpleGrading (1 1 1)",
            f"    hex (3 7 4 0 11 15 12 8) {cells} simpleGrading (1 1 1)",
        ]
    )

    # archi di cerchio: sempre a xmin, a xmax solo per il cilindro
    arcs = [
        ((4, 5), (cy, cz + radius)),
        ((5, 6), (cy - radius, cz)),
        ((6, 7), (cy, cz - radius)),
        ((7, 4), (cy + radius, cz)),
    ]
    edge_lines = [f"    arc {a} {b} ({xmin:.9g} {my:.9g} {mz:.9g})" for (a, b), (my, mz) in arcs]
    if config.mesh.domain_shape == "cylinder":
        edge_lines += [
            f"    arc {a + 8} {b + 8} ({xmax:.9g} {my:.9g} {mz:.9g})" for (a, b), (my, mz) in arcs
        ]

    inlet_faces = ["(3 2 1 0)", "(1 5 4 0)", "(2 6 5 1)", "(3 7 6 2)", "(0 4 7 3)"]
    outlet_faces = ["(8 9 10 11)", "(8 12 13 9)", "(9 13 14 10)", "(10 14 15 11)", "(11 15 12 8)"]
    wall_faces = ["(4 5 13 12)", "(5 6 14 13)", "(6 7 15 14)", "(7 4 12 15)"]

    def face_block(faces: list[str]) -> str:
        return "\n".join(f"            {face}" for face in faces)

    content = (
        f"""convertToMeters 1;

vertices
(
{vertex_lines}
);

blocks
(
{blocks}
);

edges
(
"""
        + "\n".join(edge_lines)
        + f"""
);

boundary
(
    inlet
    {{
        type patch;
        faces
        (
{face_block(inlet_faces)}
        );
    }}

    outlet
    {{
        type patch;
        faces
        (
{face_block(outlet_faces)}
        );
    }}

    walls
    {{
        type wall;
        faces
        (
{face_block(wall_faces)}
        );
    }}
);

mergePatchPairs
(
);
"""
    )

    write_file(case_dir / "system/blockMeshDict", content, "dictionary")


def generate_snappy_hex_mesh_dict(case_dir: Path, config: CaseConfig):
    stl_name = Path(config.mesh.stl_file).name
    # ponytail: il patch che snappyHexMesh crea dalla superficie prende il
    # nome della geometria (`name`). Prima era hardcoded "geometry", mentre
    # models.py::_available_patches e le boundary condition usano
    # Path(stl_file).stem: la mesh aveva un patch "geometry", 0/U e 0/p ne
    # descrivevano uno chiamato come il file, e il solver si fermava con
    # "Cannot find patchField entry". Un solo nome, qui e nel modello.
    surface_name = Path(config.mesh.stl_file).stem
    location = foam_vector(config.mesh.location_in_mesh)
    level = config.mesh.surface_refinement

    # ponytail: se non sono state definite fasce di raffinamento graduato,
    # comportamento identico a prima (un livello costante vicino alla
    # geometria) - non rompo case esistenti che non usano questo campo.
    if config.mesh.refinement_distances:
        levels_str = " ".join(f"({d.distance} {d.level})" for d in config.mesh.refinement_distances)
        geometry_refinement_region = f"""    {surface_name}
    {{
        mode distance;
        levels ({levels_str});
    }}
"""
    else:
        geometry_refinement_region = ""

    box_geometry_entries = ""
    box_refinement_regions = ""
    for box in config.mesh.refinement_boxes:
        box_min = foam_vector(box.min)
        box_max = foam_vector(box.max)
        box_geometry_entries += f"""    {box.name}
    {{
        type searchableBox;
        min {box_min};
        max {box_max};
    }}
"""
        box_refinement_regions += f"""    {box.name}
    {{
        mode inside;
        levels ((1e15 {box.level}));
    }}
"""

    content = f"""castellatedMesh true;
snap            true;
addLayers       {"true" if config.mesh.layers > 0 else "false"};

geometry
{{
    {stl_name}
    {{
        type triSurfaceMesh;
        name {surface_name};
    }}
{box_geometry_entries}}};

castellatedMeshControls
{{
    maxLocalCells       2000000;
    maxGlobalCells      10000000;
    minRefinementCells  10;
    maxLoadUnbalance    0.10;
    nCellsBetweenLevels 3;

    features
    (
    );

    refinementSurfaces
    {{
        {surface_name}
        {{
            level ({level} {level});
        }}
    }}

    resolveFeatureAngle 30;

    refinementRegions
    {{
{geometry_refinement_region}{box_refinement_regions}    }}

    locationInMesh {location};

    allowFreeStandingZoneFaces true;
}}

snapControls
{{
    nSmoothPatch    3;
    tolerance       2.0;
    nSolveIter      30;
    nRelaxIter      5;
    nFeatureSnapIter 10;
    implicitFeatureSnap false;
    explicitFeatureSnap false;
}}

addLayersControls
{{
    relativeSizes   false;

    layers
    {{
        {surface_name}
        {{
            nSurfaceLayers {config.mesh.layers};
        }}
    }}

    expansionRatio      {config.mesh.growth_ratio};
    firstLayerThickness {config.mesh.first_layer_thickness};
    minThickness        {config.mesh.first_layer_thickness * 0.25};
    nGrow               0;

    featureAngle        60;
    slipFeatureAngle    30;
    nRelaxIter          3;
    nSmoothSurfaceNormals 1;
    nSmoothNormals      3;
    nSmoothThickness    10;
    maxFaceThicknessRatio 0.5;
    maxThicknessToMedialRatio 0.3;
    minMedianAxisAngle  90;
    nBufferCellsNoExtrude 0;
    nLayerIter          50;
}}

meshQualityControls
{{
    maxNonOrtho       65;
    maxBoundarySkewness 20;
    maxInternalSkewness 4;
    maxConcave        80;
    minFlatness       0.5;
    minVol            1e-13;
    minTetQuality     1e-30;
    minArea           -1;
    minTwist          0.02;
    minDeterminant    0.001;
    minFaceWeight     0.05;
    minVolRatio       0.01;
    minTriangleTwist  -1;

    nSmoothScale      4;
    errorReduction    0.75;
}}

debug 0;

mergeTolerance 1e-6;
"""

    write_file(case_dir / "system/snappyHexMeshDict", content, "dictionary")


def generate_cfmesh_dict(case_dir: Path, config: CaseConfig):
    """system/meshDict per cfMesh (cartesianMesh).

    cfMesh e' l'alternativa a snappyHexMesh per geometrie industriali
    "sporche": genera una mesh cartesiana con raffinamento vicino alla
    superficie e strati limite, senza richiedere un background blockMesh.

    Il dizionario e' volutamente minimale: le chiavi che cfMesh ignora o
    che richiedono patch specifiche (patchBoundaryLayers con nomi noti)
    restano fuori. `boundaryLayers` senza `patchBoundaryLayers` si applica a
    tutte le pareti, che e' il comportamento che ci serve.

    Verificato con cartesianMesh di OpenFOAM v2406 su un cubo chiuso:
    cartesianMesh mescola il volume DELIMITATO dalla superficie, quindi per
    aerodinamica esterna lo STL deve descrivere il dominio (un contenitore
    con la cavita' dell'oggetto), non il solo oggetto. Con `cfmesh_domain
    = "external"` quel contenitore lo costruisce app/cfmesh_domain.py (box
    del dominio + oggetto in cavita', con patch inlet/outlet/walls) e qui si
    punta `surfaceFile` al file derivato `_domain.stl`.

    `surfaceFile` e' relativo alla radice del caso: cfMesh non cerca in
    constant/triSurface come snappyHexMesh (senza il prefisso si ferma con
    "No such file <case>/box.stl").
    """
    stl_name = Path(config.mesh.stl_file).name
    if not stl_name:
        return

    external = config.mesh.cfmesh_domain == "external"
    surface_name = domain_path(case_dir, stl_name).name if external else stl_name

    spans = [
        abs(hi - lo) / max(1, cells)
        for lo, hi, cells in zip(config.mesh.domain_min, config.mesh.domain_max, config.mesh.cells)
    ]
    # Dimensione massima: quella scelta dall'utente (global size della UI)
    # oppure la cella media del dominio. cfMesh non usa i conteggi per
    # direzione, solo dimensioni assolute.
    max_cell_size = config.mesh.max_cell_size or round((sum(spans) / len(spans)) or 0.1, 6)
    boundary_cell_size = max_cell_size / (2 ** max(0, config.mesh.surface_refinement))
    # cfMesh rifiuta minCellSize > boundaryCellSize: il minimo e' sempre
    # legato alla cella di bordo, anche se l'utente ne indica uno piu'
    # grande.
    min_cell_size = min(
        config.mesh.min_cell_size or max(boundary_cell_size / 8, 1e-8),
        boundary_cell_size,
    )

    object_refinements = ""
    for box in config.mesh.refinement_boxes:
        object_refinements += f"""    {box.name}
    {{
        type box;
        min {foam_vector(box.min)};
        max {foam_vector(box.max)};
        cellSize {(max_cell_size / (2 ** max(0, box.level))):.8g};
    }}
"""

    # Raffinamento locale vicino alla superficie.
    #
    # cfMesh ha UNA fascia graduata per superficie (`localRefinement`:
    # cellSize + refinementThickness in numero di celle), mentre
    # snappyHexMesh accetta una lista di fasce per distanza. Le fasce della
    # UI vengono quindi ridotte alla piu' fine (cellSize) e alla piu' ampia
    # (spessore): la transizione tra le due la fa la crescita automatica di
    # cfMesh verso maxCellSize, non un secondo livello esplicito. Scriverne
    # una per fascia produrrebbe un dizionario che cfMesh ignora in parte.
    #
    # Senza fasce definite non si scrive nulla: `boundaryCellSize` copre gia'
    # il raffinamento a parete, e una fascia implicita cambierebbe il
    # comportamento dei casi esistenti senza che l'utente l'abbia chiesto.
    local_refinement = ""
    if config.mesh.refinement_distances:
        finest = min(
            config.mesh.refinement_distances,
            key=lambda band: max_cell_size / (2 ** max(0, band.level)),
        )
        finest_cell_size = max(
            max_cell_size / (2 ** max(0, finest.level)),
            min_cell_size,
        )
        widest_distance = max(band.distance for band in config.mesh.refinement_distances)
        thickness_in_cells = max(1.0, widest_distance / finest_cell_size)

        local_refinement = f"""localRefinement
{{
    \"{surface_name}\"
    {{
        cellSize            {finest_cell_size:.8g};
        refinementThickness {thickness_in_cells:.8g};
    }}
}}

"""

    boundary_layers = ""
    if config.mesh.layers > 0:
        # maxFirstLayerThickness e' assoluto in cfMesh; con thicknessRatio
        # controlla la crescita degli strati successivi.
        boundary_layers = f"""boundaryLayers
{{
    nLayers                 {config.mesh.layers};
    thicknessRatio          {config.mesh.growth_ratio};
    maxFirstLayerThickness  {config.mesh.first_layer_thickness};
    allowDiscontinuity      0;
}}

"""

    content = f"""surfaceFile "constant/triSurface/{surface_name}";

maxCellSize             {max_cell_size:.8g};
boundaryCellSize        {boundary_cell_size:.8g};
boundaryCellSizeRefinementThickness {boundary_cell_size * 2:.8g};
minCellSize             {min_cell_size:.8g};

{local_refinement}{boundary_layers}objectRefinements
{{
{object_refinements}}}

surfaceFeatureExtraction
{{
    {surface_name}
    {{
        featureAngle 30;
    }}
}}
"""

    write_file(case_dir / "system/meshDict", content, "dictionary")

    if external:
        generate_change_dictionary_dict(case_dir)


def generate_change_dictionary_dict(case_dir: Path):
    """Tipi di patch per il dominio esterno cfMesh.

    cfMesh crea tutte le patch come `wall`, anche quelle del box che sono
    inlet/outlet. Con `wall` il solver applica le wall function e `wallDist`
    misura la distanza dalla parete piu' vicina, quindi il box del dominio
    entrerebbe nel calcolo della distanza di parete dell'oggetto e
    falserebbe il kOmegaSST. `changeDictionary` (utility OpenFOAM) riscrive
    il tipo delle patch gia' esistenti; il worker lo lancia subito dopo
    cartesianMesh, solo per il dominio esterno.
    """

    content = """boundary
{
    inlet
    {
        type            patch;
    }
    outlet
    {
        type            patch;
    }
}
"""

    write_file(case_dir / "system/changeDictionaryDict", content, "dictionary")


def generate_transport_properties(case_dir: Path, config: CaseConfig):
    if is_multiphase(config.physics.solver):
        p = config.physics
        content = f"""phases          (water air);

water
{{
    transportModel  Newtonian;
    nu              {p.nu};
    rho             {p.rho};
}}

air
{{
    transportModel  Newtonian;
    nu              {p.nu2};
    rho             {p.rho2};
}}

sigma            {p.surface_tension};
"""
        write_file(case_dir / "constant/transportProperties", content, "dictionary")
        return

    content = f"""transportModel  Newtonian;

nu              [0 2 -1 0 0 0 0] {config.physics.nu};
"""

    write_file(case_dir / "constant/transportProperties", content, "dictionary")


def generate_thermophysical_properties(case_dir: Path, config: CaseConfig):
    """Solo per solver compressibili/buoyant. Struttura standard
    heRhoThermo/pureMixture/const/hConst/perfectGas/sensibleEnthalpy:
    è la stessa usata nel tutorial ufficiale buoyantSimpleFoam/hotRoom,
    stabile da molte versioni di OpenFOAM. perfectGas richiede un gas
    (aria): per liquidi il validator su PhysicsConfig blocca prima che
    si arrivi qui.
    """
    mu_dynamic = config.physics.nu * config.physics.rho

    content = f"""thermoType
{{
    type            heRhoThermo;
    mixture         pureMixture;
    transport       const;
    thermo          hConst;
    equationOfState perfectGas;
    specie          specie;
    energy          sensibleEnthalpy;
}}

mixture
{{
    specie
    {{
        molWeight   28.9;
    }}
    thermodynamics
    {{
        Cp          1005;
        Hf          0;
    }}
    transport
    {{
        mu          {mu_dynamic};
        Pr          0.7;
    }}
}}
"""

    write_file(case_dir / "constant/thermophysicalProperties", content, "dictionary")


def generate_turbulence_properties(case_dir: Path, config: CaseConfig):
    model = config.physics.turbulence
    if config.physics.laminar:
        simulation = "laminar"
        block = ""
    elif model in LES_TURBULENCE_MODELS or model in DES_TURBULENCE_MODELS:
        # OpenFOAM implementa LES e DES come simulationType LES con
        # sotto-dizionario LES: LESModel e' il modello SGS (WALE,
        # Smagorinsky) oppure il modello DES ibrido (kOmegaSSTDES,
        # SpalartAllmarasDES); delta cubeRootVol e' il filtro di griglia.
        simulation = "LES"
        block = f"""LES
{{
    LESModel        {model};
    turbulence      on;
    printCoeffs     on;
    delta           cubeRootVol;
}}
"""
    else:
        simulation = "RAS"
        block = f"""RAS
{{
    RASModel        {model};
    turbulence      on;
    printCoeffs     on;
}}
"""

    content = f"""simulationType  {simulation};

{block}
"""

    write_file(case_dir / "constant/turbulenceProperties", content, "dictionary")


def generate_set_fields_dict(case_dir: Path, config: CaseConfig) -> None:
    xmin, ymin, zmin = config.mesh.domain_min
    xmax, ymax, zmax = config.mesh.domain_max
    mid_z = (zmin + zmax) / 2.0

    content = f"""defaultFieldValues
(
    volScalarFieldValue alpha.water 0
);

regions
(
    boxToCell
    {{
        box ({xmin} {ymin} {zmin}) ({xmax} {ymax} {mid_z});
        fieldValues
        (
            volScalarFieldValue alpha.water 1
        );
    }}
);
"""
    write_file(case_dir / "system/setFieldsDict", content, "dictionary")
