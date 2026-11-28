"""Generatori di campo OpenFOAM basati su foamlib.

Ogni file scritto qui passa da un serializzatore vero (foamlib) invece che
da f-string: l'header FoamFile e' automatico e i valori non possono
rompere la sintassi del dizionario.

Un solo punto decide il tipo di boundary condition per patch "speciali"
(symmetry, symmetryPlane, empty, wedge, cyclic): per queste patch il tipo
deve essere lo stesso per *tutti* i campi (U, p, T, k, epsilon, ...),
altrimenti OpenFOAM accetta il file ma la fisica e' sbagliata.
"""

from pathlib import Path

from foamlib import DimensionSet, FoamFieldFile, FoamFile

from app.models import BoundaryCondition, CaseConfig
from app.foam_templates.solver_info import is_buoyant, is_compressible

# Patch il cui tipo di campo e' imposto dalla topologia, non dalla fisica.
# Il valore in BoundaryCondition.patch_type coincide con il tipo OpenFOAM
# da scrivere nel campo (eccezione: symmetryPlane resta symmetryPlane).
TOPOLOGY_PATCH_TYPES = {"symmetry", "symmetryPlane", "empty", "wedge", "cyclic"}

# Modelli che risolvono k e omega (omega-equation).
K_OMEGA_MODELS = {"kOmegaSST"}
# Modelli che risolvono k ed epsilon (epsilon-equation).
K_EPSILON_MODELS = {"kEpsilon", "realizableKE", "RNGkEpsilon"}
# Modelli a una equazione.
SPALART_ALLMARAS_MODELS = {"SpalartAllmaras"}


def _topology_type(bc: BoundaryCondition) -> str | None:
    if bc.patch_type in TOPOLOGY_PATCH_TYPES:
        return bc.patch_type
    return None


def _boundary_condition_U(bc: BoundaryCondition) -> dict:
    """Traduce una BoundaryCondition nella entry boundaryField di 0/U."""
    topology = _topology_type(bc)
    if topology:
        return {"type": topology}

    if bc.U_type == "fixedValue":
        return {"type": "fixedValue", "value": list(bc.U_value)}
    if bc.U_type == "noSlip":
        return {"type": "noSlip"}
    if bc.U_type == "slip":
        return {"type": "slip"}
    if bc.U_type == "movingWallVelocity":
        return {"type": "movingWallVelocity", "value": list(bc.U_value)}
    if bc.U_type == "inletOutlet":
        return {
            "type": "inletOutlet",
            "inletValue": list(bc.U_value),
            "value": list(bc.U_value),
        }
    # zeroGradient, o qualunque valore non riconosciuto: fallback sicuro.
    return {"type": "zeroGradient"}


# I solver comprimibili leggono p in Pa assoluti, non come pressione
# cinematica: questa e' la pressione di riferimento aggiunta al valore
# gauge della UI (vedi write_p).
ATMOSPHERIC_PRESSURE = 101325.0


def _boundary_condition_p(
    bc: BoundaryCondition, calculated: bool = False, pressure_offset: float = 0.0
) -> dict:
    """entry boundaryField di 0/p (e 0/p_rgh per i solver buoyant).

    calculated=True e' il caso 0/p per i solver buoyant: p viene
    ricalcolato dal solver a ogni iterazione (p = p_rgh + rho*g*h),
    tranne dove serve un valore esplicito.
    """
    topology = _topology_type(bc)
    if topology:
        return {"type": topology}

    if calculated:
        if bc.p_type == "fixedValue":
            return {"type": "calculated", "value": bc.p_value + pressure_offset}
        return {"type": "calculated", "value": pressure_offset}

    if bc.p_type == "fixedValue":
        return {"type": "fixedValue", "value": bc.p_value + pressure_offset}
    return {"type": "zeroGradient"}


def _write_scalar_field(
    path: Path,
    dimensions: DimensionSet,
    internal_field,
    boundary_field: dict,
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    field = FoamFieldFile(path)
    field.dimensions = dimensions
    field.internal_field = internal_field
    field.boundary_field = boundary_field


def write_p(case_dir: Path, config: CaseConfig) -> None:
    """0/p, piu' 0/p_rgh per i solver buoyant.

    Dimensioni: i solver incomprimibili usano la pressione cinematica
    [0 2 -2 0 0 0 0], quelli comprimibili la pressione dinamica
    [1 -1 -2 0 0 0 0]. Scriverle uguali per entrambi faceva fallire i
    solver rho* con un errore di dimensioni all'avvio.
    """
    physics = config.physics
    compressible = is_compressible(physics.solver)
    pressure_dimensions = (
        DimensionSet(mass=1, length=-1, time=-2)
        if compressible
        else DimensionSet(length=2, time=-2)
    )

    # ponytail: la pressione della UI e' una sovrapressione (0 = ambiente).
    # I solver comprimibili pero' la usano in Pa assoluti per ricavare la
    # densita' (rho = p/(R*T)): con 0 la densita' e' nulla, la pressione
    # diventa NaN al primo timestep e il solver si ferma con "Wrong token
    # type - expected scalar value ... word 'nan'" rileggendo
    # system/data/solver/p. Si aggiunge quindi la pressione atmosferica,
    # come nei tutorial compressibili (0/p e 0/p_rgh a 1e5).
    pressure_offset = ATMOSPHERIC_PRESSURE if compressible else 0.0
    internal_pressure = physics.pressure + pressure_offset

    boundary = {
        bc.name: _boundary_condition_p(bc, pressure_offset=pressure_offset)
        for bc in config.boundaries
    }

    if is_buoyant(physics.solver):
        _write_scalar_field(
            case_dir / "0" / "p_rgh",
            pressure_dimensions,
            internal_pressure,
            boundary,
        )
        calculated_boundary = {
            bc.name: _boundary_condition_p(
                bc, calculated=True, pressure_offset=pressure_offset
            )
            for bc in config.boundaries
        }
        _write_scalar_field(
            case_dir / "0" / "p",
            pressure_dimensions,
            internal_pressure,
            calculated_boundary,
        )
        return

    _write_scalar_field(
        case_dir / "0" / "p",
        pressure_dimensions,
        internal_pressure,
        boundary,
    )


def write_g(case_dir: Path, config: CaseConfig) -> None:
    """constant/g: uniformDimensionedVectorField, senza boundaryField."""
    g_path = case_dir / "constant" / "g"
    g_path.parent.mkdir(parents=True, exist_ok=True)

    field = FoamFile(g_path)
    field["FoamFile", "class"] = "uniformDimensionedVectorField"
    field["dimensions"] = DimensionSet(length=1, time=-2)
    field["value"] = list(config.physics.gravity)


def _boundary_condition_T(bc: BoundaryCondition) -> dict:
    topology = _topology_type(bc)
    if topology:
        return {"type": topology}

    if bc.T_type == "fixedValue":
        return {"type": "fixedValue", "value": bc.T_value}
    if bc.T_type == "inletOutlet":
        return {"type": "inletOutlet", "inletValue": bc.T_value, "value": bc.T_value}
    return {"type": "zeroGradient"}


def write_T(case_dir: Path, config: CaseConfig) -> None:
    """0/T per qualunque solver che risolve l'energia (buoyant o rho*)."""
    boundary = {bc.name: _boundary_condition_T(bc) for bc in config.boundaries}
    _write_scalar_field(
        case_dir / "0" / "T",
        DimensionSet(temperature=1),
        config.physics.temperature,
        boundary,
    )


def write_alphat(case_dir: Path, config: CaseConfig) -> None:
    """0/alphat: richiesto dai solver comprimibili con turbolenza attiva."""
    boundary = {}
    for bc in config.boundaries:
        topology = _topology_type(bc)
        if topology:
            boundary[bc.name] = {"type": topology}
        elif bc.patch_type == "wall":
            # variants "compressible::" obbligatoria: quella senza prefisso
            # e' la versione incomprimibile, che cerca nu in
            # constant/transportProperties (assente nei casi comprimibili,
            # dove la viscosita' viene dalla termodinamica) e fa fallire
            # l'avvio con "failed lookup of transportProperties".
            boundary[bc.name] = {
                "type": "compressible::alphatWallFunction",
                "Prt": 0.85,
                "value": 0,
            }
        else:
            boundary[bc.name] = {"type": "calculated", "value": 0}

    _write_scalar_field(
        case_dir / "0" / "alphat",
        DimensionSet(mass=1, length=-1, time=-1),
        0,
        boundary,
    )


# Funzione di parete standard per ciascuna variabile di turbolenza.
TURBULENCE_WALL_TYPES = {
    "k": "kqRWallFunction",
    "omega": "omegaWallFunction",
    "epsilon": "epsilonWallFunction",
    "nuTilda": "fixedValue",
}


# attributi di BoundaryCondition che descrivono ciascuna variabile.
TURBULENCE_FIELD_ATTRS = {
    "k": ("k_type", "k_value"),
    "omega": ("omega_type", "omega_value"),
    "epsilon": ("epsilon_type", "epsilon_value"),
    "nuTilda": ("nuTilda_type", "nuTilda_value"),
}


def _boundary_condition_turbulence(bc: BoundaryCondition, field: str) -> dict:
    topology = _topology_type(bc)
    if topology:
        return {"type": topology}

    type_attr, value_attr = TURBULENCE_FIELD_ATTRS[field]
    if bc.patch_type == "wall":
        return {"type": TURBULENCE_WALL_TYPES[field], "value": getattr(bc, value_attr)}
    return {"type": getattr(bc, type_attr), "value": getattr(bc, value_attr)}


def _write_turbulence_field(
    case_dir: Path,
    config: CaseConfig,
    name: str,
    dimensions: DimensionSet,
    internal_field: float,
) -> None:
    boundary = {
        bc.name: _boundary_condition_turbulence(bc, name)
        for bc in config.boundaries
    }
    _write_scalar_field(
        case_dir / "0" / name,
        dimensions,
        internal_field,
        boundary,
    )


def write_nut(case_dir: Path, config: CaseConfig) -> None:
    """0/nut: la viscosita' turbolenta e' letta da tutti i modelli RAS.

    Senza questo file i solver turbolenti si fermano subito con
    "cannot find file 0/nut", prima ancora di iniziare a risolvere.

    La funzione di parete dipende dalla compressibilita': i solver
    comprimibili usano nutUWallFunction, che ricava nut dalla velocita'
    d'attrito, mentre nutkWallFunction (incomprimibile) cerca nu" in
    constant/transportProperties e con un solver comprimibile - dove quel
    file non esiste, perche' la viscosita' viene dalla termodinamica -
    fa fallire l'avvio con "failed lookup of transportProperties".
    """
    model = config.physics.turbulence
    if model in SPALART_ALLMARAS_MODELS:
        wall_type = "nutLowReWallFunction"
    elif is_compressible(config.physics.solver):
        wall_type = "nutUWallFunction"
    else:
        wall_type = "nutkWallFunction"

    boundary = {}
    for bc in config.boundaries:
        topology = _topology_type(bc)
        if topology:
            boundary[bc.name] = {"type": topology}
        elif bc.patch_type == "wall":
            boundary[bc.name] = {"type": wall_type, "value": 0}
        else:
            boundary[bc.name] = {"type": "calculated", "value": 0}

    _write_scalar_field(
        case_dir / "0" / "nut",
        DimensionSet(length=2, time=-1),
        0,
        boundary,
    )


def write_turbulence_fields(case_dir: Path, config: CaseConfig) -> None:
    """Scrive i campi del modello di turbolenza selezionato.

    Ogni modello ha le sue variabili: kOmegaSST risolve k e omega,
    kEpsilon/realizableKE/RNGkEpsilon risolvono k ed epsilon,
    SpalartAllmaras risolve nuTilda. Scrivere sempre k e omega (come
    faceva la versione precedente) produceva casi che il solver
    rifiutava: kEpsilon cercava 0/epsilon, che non esisteva.
    """
    model = config.physics.turbulence

    if model in K_OMEGA_MODELS:
        _write_turbulence_field(
            case_dir, config, "k", DimensionSet(length=2, time=-2), 0.1,
        )
        _write_turbulence_field(
            case_dir, config, "omega", DimensionSet(time=-1), 1.0,
        )
    elif model in K_EPSILON_MODELS:
        _write_turbulence_field(
            case_dir, config, "k", DimensionSet(length=2, time=-2), 0.1,
        )
        _write_turbulence_field(
            case_dir, config, "epsilon", DimensionSet(length=2, time=-3), 1.0,
        )
    elif model in SPALART_ALLMARAS_MODELS:
        _write_turbulence_field(
            case_dir, config, "nuTilda", DimensionSet(length=2, time=-1), 0.0,
        )
    else:
        # Modello non riconosciuto: non scrivere campi sbagliati. Il
        # worker blocca comunque i solver fuori whitelist.
        return

    write_nut(case_dir, config)


def write_U(case_dir: Path, config: CaseConfig) -> None:
    u_path = case_dir / "0" / "U"
    u_path.parent.mkdir(parents=True, exist_ok=True)

    field = FoamFieldFile(u_path)
    field.dimensions = DimensionSet(length=1, time=-1)
    field.internal_field = list(config.physics.velocity)
    field.boundary_field = {
        bc.name: _boundary_condition_U(bc) for bc in config.boundaries
    }
