"""Dizionari OpenFOAM del caso (system/, constant/).

I campi in 0/ sono scritti da foam_templates/fields.py tramite foamlib: li'
l'header FoamFile e la sintassi non dipendono da f-string. Qui restano i
dizionari di system/ e constant/, scritti come testo con l'header aggiunto
da write_file().

La classificazione dei solver (SIMPLE/PISO/PIMPLE, buoyant, comprimibile)
sta in foam_templates/solver_info.py: questo modulo la importa, e
foam_templates/ non importa da qui (evita un ciclo di import).
"""

import json
from pathlib import Path
from app.cfmesh_domain import build_external_domain, domain_path
from app.models import CaseConfig
from app.foam_templates.fields import write_U, write_p, write_g, write_T, write_alphat, write_turbulence_fields
from app.foam_templates.solver_info import (
    STEADY_STATE_SOLVERS,
    is_buoyant,
    is_compressible,
    solver_algorithm,
)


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

    path.write_text(content, encoding="utf-8")


def generate_case_files(case_dir: Path, config: CaseConfig, meta: dict):
    # ponytail: la sorgente di verita' del solver e' la configurazione
    # fisica, non il campo "solver" salvato alla creazione del caso. Prima
    # `meta` vinceva: cambiando il solver nella UI (es. da simpleFoam a
    # buoyantSimpleFoam) l'application in controlDict restava il vecchio
    # solver mentre i campi/termodinamica erano generati per quello nuovo.
    solver = config.physics.solver
    meta = {**meta, "solver": solver}

    write_file(case_dir / "case.json", json.dumps(meta, indent=2))
    write_file(case_dir / "config.json", config.model_dump_json(indent=2))

    generate_control_dict(case_dir, config, solver)
    generate_fv_schemes(case_dir, solver, config.physics.turbulence)
    generate_fv_solution(case_dir, solver)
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

    # ponytail: T e alphat servono a TUTTI i solver che risolvono
    # l'energia, non solo ai buoyant. rhoSimpleFoam/rhoPimpleFoam sono
    # comprimibili ma non buoyant: prima non ricevevano ne' 0/T ne'
    # 0/alphat e si fermavano subito cercandoli.
    if is_buoyant(solver):
        write_g(case_dir, config)

    if is_compressible(solver):
        write_T(case_dir, config)
        if not config.physics.laminar:
            write_alphat(case_dir, config)

    if not config.physics.laminar:
        write_turbulence_fields(case_dir, config)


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
        patches         ({' '.join(fo.patches)});
        rho             rhoInf;
        rhoInf          {fo.rho};
        CofR            {foam_vector(fo.origin)};
    }}""")

        if fo.type == "probes":
            probe_locations = "\n        ".join(
                foam_vector(p) for p in fo.probe_locations
            )
            functions.append(f"""    {fo.name}
    {{
        type            probes;
        libs            ("libsampling.so");
        writeControl    timeStep;
        writeInterval   1;
        fields          ({' '.join(fo.fields)});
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
        patches         ({' '.join(fo.patches)});
        writeControl    timeStep;
        writeInterval   1;
    }}""")

    functions_block = "\n".join(functions)

    content = f"""application     {solver};

startFrom       latestTime;
startTime       0;

stopAt          endTime;
endTime         {config.physics.end_time};

deltaT          {config.physics.delta_t};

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


def generate_fv_schemes(case_dir: Path, solver: str, turbulence: str = ""):
    ddt_scheme = "steadyState" if solver in STEADY_STATE_SOLVERS else "Euler"
    compressible = is_compressible(solver)

    energy_div = (
        "    div(phi,h)      bounded Gauss upwind;\n"
        "    div(phi,e)      bounded Gauss upwind;\n"
        "    div(phi,K)      bounded Gauss upwind;\n"
        if compressible else ""
    )
    energy_laplacian = (
        "    laplacian(alphaEff,h) Gauss linear corrected;\n"
        if compressible else ""
    )

    # I solver comprimibili accoppiano la pressione tramite un flusso
    # dedicato phid: senza questa entry rhoSimpleFoam/rhoPimpleFoam (e i
    # buoyant) si fermano con "cannot find div scheme for div(phid,...)".
    if compressible:
        pressure_coupling = (
            "    div(phid,p_rgh)  Gauss upwind;\n"
            if is_buoyant(solver)
            else "    div(phid,p)      Gauss upwind;\n"
        )
    else:
        pressure_coupling = ""

    # nuTilda e' l'equazione di trasporto di Spalart-Allmaras; le altre
    # entry restano perche' OpenFOAM ignora (con un warning) gli schemi
    # dichiarati e non usati.
    extra_div = "    div(phi,nuTilda) bounded Gauss upwind;\n" if turbulence in {"SpalartAllmaras"} else ""

    # Il termine viscoso del momento dipende dalla compressibilita': i
    # solver incomprimibili risolvono U e usano nuEff, quelli comprimibili
    # risolvono rho*U e cercano rho*nuEff. Con la entry sbagliata
    # rhoSimpleFoam/rhoPimpleFoam e i buoyant si fermano subito con
    # "Entry 'div(((rho*nuEff)*dev2(T(grad(U)))))' not found".
    momentum_div = (
        "    div(((rho*nuEff)*dev2(T(grad(U))))) Gauss linear;\n"
        if compressible
        else "    div((nuEff*dev2(T(grad(U))))) Gauss linear;\n"
    )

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
{extra_div}{pressure_coupling}{energy_div}{momentum_div}}}

laplacianSchemes
{{
    default         Gauss linear corrected;
{energy_laplacian}}}

interpolationSchemes
{{
    default         linear;
}}

snGradSchemes
{{
    default         corrected;
}}

wallDist
{{
    method          meshWave;
}}
"""

    write_file(case_dir / "system/fvSchemes", content, "dictionary")


def generate_fv_solution(case_dir: Path, solver: str):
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
    pressure_block = f"""    {pressure_field_name}
    {{
        solver          GAMG;
        smoother        DICGaussSeidel;
        tolerance       1e-7;
        relTol          0.01;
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
    # PISO e PIMPLE richiedono nCorrectors; SIMPLE no. PIMPLE aggiunge
    # anche nOuterCorrectors (1 = comportamento PISO-like stabile).
    correctors = ""
    if algorithm == "PISO":
        correctors = "    nCorrectors     2;\n"
    elif algorithm == "PIMPLE":
        correctors = "    nOuterCorrectors 1;\n    nCorrectors     2;\n"

    # residualControl vale come criterio di convergenza del loop SIMPLE. Nei
    # solver transient (PISO/PIMPLE) le voci devono essere dizionari con
    # tolerance/relTol, e un valore scalare fa fallire l'avvio con
    # "Residual data for p must be specified as a dictionary". Li' il
    # controllo non serve (il numero di correttori e' fisso), quindi si
    # omette del tutto - come nei tutorial pisoFoam/pimpleFoam.
    # PISO e PIMPLE risolvono l'ultimo correttore con dizionari dedicati
    # (<campo>Final): se mancano, il solver si ferma al primo timestep con
    # "Entry 'pFinal' not found in dictionary system/fvSolution/solvers".
    # Vanno scritti per ogni campo risolto, compresi rho e l'energia dei
    # solver comprimibili.
    final_blocks = ""
    if algorithm in {"PISO", "PIMPLE"}:
        final_blocks = f"""    {pressure_field_name}Final
    {{
        solver          GAMG;
        smoother        DICGaussSeidel;
        tolerance       1e-8;
        relTol          0;
    }}

    UFinal
    {{
        solver          smoothSolver;
        smoother        GaussSeidel;
        tolerance       1e-8;
        relTol          0;
    }}

    "(k|omega|epsilon|nuTilda)Final"
    {{
        solver          smoothSolver;
        smoother        GaussSeidel;
        tolerance       1e-8;
        relTol          0;
    }}

"""
        if compressible:
            final_blocks += """    "(h|e)Final"
    {
        solver          smoothSolver;
        smoother        GaussSeidel;
        tolerance       1e-8;
        relTol          0;
    }

    rhoFinal
    {
        solver          diagonal;
    }

"""

    residual_control = ""
    if algorithm == "SIMPLE":
        residual_control = f"""
    residualControl
    {{
        {pressure_field_name}               1e-5;
        U               1e-5;
        "(k|omega|epsilon|nuTilda)" 1e-5;
{residual_energy}    }}
"""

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
{energy_block}{final_blocks}}}

{algorithm}
{{
{correctors}    nNonOrthogonalCorrectors 0;
    pRefCell        0;
    pRefValue       0;{algorithm_extra}{residual_control}}}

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
        nuTilda         0.7;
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

    vertex_lines = "\n".join(
        f"    ({x} {y} {z})" for x, y, z in vertices
    )

    content = f"""convertToMeters 1;

vertices
(
{vertex_lines}
);

blocks
(
    hex (0 1 2 3 4 5 6 7) ({nx} {ny} {nz}) simpleGrading (1 1 1)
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
            (0 1 5 4)
            (2 3 7 6)
            (0 3 2 1)
            (4 5 6 7)
        );
    }}
);

mergePatchPairs
(
);
"""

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
        levels_str = " ".join(
            f"({d.distance} {d.level})" for d in config.mesh.refinement_distances
        )
        geometry_refinement_region = f"""    geometry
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
addLayers       {'true' if config.mesh.layers > 0 else 'false'};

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
    relativeSizes   true;

    layers
    {{
        {surface_name}
        {{
            nSurfaceLayers {config.mesh.layers};
        }}
    }}

    expansionRatio      {config.mesh.growth_ratio};
    finalLayerThickness 0.3;
    minThickness        0.1;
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
    con la cavità dell'oggetto), non il solo oggetto. Con `cfmesh_domain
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
        for lo, hi, cells in zip(
            config.mesh.domain_min, config.mesh.domain_max, config.mesh.cells
        )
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

    # cfMesh risolve surfaceFile rispetto alla radice del caso, non a
    # constant/triSurface come snappyHexMesh: con il solo nome del file
    # cartesianMesh si ferma con "No such file <case>/box.stl".
    content = f"""surfaceFile \"constant/triSurface/{surface_name}\";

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
    content = f"""transportModel  Newtonian;

nu              [0 2 -1 0 0 0 0] {config.physics.nu};
"""

    write_file(case_dir / "constant/transportProperties", content, "dictionary")


def generate_thermophysical_properties(case_dir: Path, config: CaseConfig):
    """Solo per solver compressibili/buoyant.

    Il tipo di termodinamica dipende dalla famiglia di solver: i buoyant
    usano heRhoThermo (densita' risolta dall'equazione di stato e dalla
    pressione idrostatica, tutorial buoyantSimpleFoam/hotRoom), i
    comprimibili non buoyant usano hePsiThermo (psi = comprimibilita',
    tutorial rhoSimpleFoam). Usare heRhoThermo per rhoSimpleFoam produce
    un caso che il solver rifiuta.

    perfectGas richiede un gas (aria): per liquidi il validator su
    PhysicsConfig blocca prima che si arrivi qui.
    """
    mu_dynamic = config.physics.nu * config.physics.rho
    thermo_type = "heRhoThermo" if is_buoyant(config.physics.solver) else "hePsiThermo"

    content = f"""thermoType
{{
    type            {thermo_type};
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
    if config.physics.laminar:
        simulation = "laminar"
        block = ""
    else:
        simulation = "RAS"
        block = f"""RAS
{{
    RASModel        {config.physics.turbulence};
    turbulence      on;
    printCoeffs     on;
}}
"""

    content = f"""simulationType  {simulation};

{block}
"""

    write_file(case_dir / "constant/turbulenceProperties", content, "dictionary")

