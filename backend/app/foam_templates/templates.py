"""Configurazioni iniziali dei template di progetto (Fase 4.1).

Un template non e' piu' una sola etichetta: scegliere "Scambio Termico"
alla creazione imposta solver, condizioni al contorno, mesh e parametri di
run coerenti. La config completa resta modificabile nel wizard come prima.
"""

from __future__ import annotations

from app.models import BoundaryCondition, CaseConfig


def _default_boundaries() -> list[BoundaryCondition]:
    return [
        BoundaryCondition(name="inlet"),
        BoundaryCondition(name="outlet", U_type="zeroGradient", p_type="fixedValue", p_value=0.0),
        BoundaryCondition(name="walls", patch_type="wall", U_type="noSlip", p_type="zeroGradient"),
    ]


def internal_flow(config: CaseConfig) -> None:
    config.physics.solver = "simpleFoam"
    config.physics.velocity = [5.0, 0.0, 0.0]
    config.physics.end_time = 500.0
    config.mesh.mesh_type = "blockMesh"
    config.mesh.cells = [60, 20, 20]
    config.boundaries = _default_boundaries()


def external_aero(config: CaseConfig) -> None:
    config.physics.solver = "simpleFoam"
    config.physics.velocity = [30.0, 0.0, 0.0]
    config.physics.end_time = 1000.0
    config.mesh.mesh_type = "snappyHexMesh"
    config.mesh.surface_refinement = 3
    config.mesh.layers = 3
    config.mesh.refinement_boxes = []
    config.boundaries = _default_boundaries()
    config.function_objects = [fo for fo in config.function_objects if fo.type == "forces"]


def pipe_flow(config: CaseConfig) -> None:
    config.physics.solver = "simpleFoam"
    config.physics.velocity = [1.0, 0.0, 0.0]
    config.mesh.mesh_type = "blockMesh"
    config.mesh.cells = [80, 20, 20]
    config.boundaries = _default_boundaries()


def heat_transfer(config: CaseConfig) -> None:
    """Convezione con scambio termico: solver buoyant, aria, parete calda."""
    config.physics.solver = "buoyantSimpleFoam"
    config.physics.fluid = "air"
    config.physics.rho = 1.225
    config.physics.nu = 1.5e-05
    config.physics.turbulence = "kOmegaSST"
    config.physics.laminar = False
    config.physics.temperature = 300.0
    config.physics.gravity = [0.0, 0.0, -9.81]
    config.physics.velocity = [0.5, 0.0, 0.0]
    config.physics.end_time = 200.0
    config.mesh.mesh_type = "blockMesh"
    config.boundaries = [
        BoundaryCondition(
            name="inlet",
            U_type="fixedValue",
            U_value=[0.5, 0.0, 0.0],
            p_type="zeroGradient",
            T_type="fixedValue",
            T_value=300.0,
        ),
        BoundaryCondition(
            name="outlet",
            U_type="zeroGradient",
            p_type="fixedValue",
            p_value=0.0,
            T_type="zeroGradient",
        ),
        BoundaryCondition(
            name="walls",
            patch_type="wall",
            U_type="noSlip",
            p_type="zeroGradient",
            T_type="fixedValue",
            T_value=350.0,
        ),
    ]


def transient(config: CaseConfig) -> None:
    config.physics.solver = "pimpleFoam"
    config.physics.velocity = [10.0, 0.0, 0.0]
    config.physics.end_time = 2.0
    config.physics.delta_t = 0.01
    config.physics.write_interval = 0.1
    config.mesh.mesh_type = "blockMesh"
    config.boundaries = _default_boundaries()


def custom(config: CaseConfig) -> None:
    """Nessuna modifica oltre ai default di CaseConfig."""
    return None


TEMPLATES = {
    "internal_flow": internal_flow,
    "external_aero": external_aero,
    "pipe_flow": pipe_flow,
    "heat_transfer": heat_transfer,
    "transient": transient,
    "empty": custom,
}


def apply_template(config: CaseConfig, template: str) -> CaseConfig:
    """Applica il template alla config; stringa vuota o 'empty' lascia i default.

    Solleva ValueError per un template sconosciuto: meglio un 422 chiaro che
    un progetto che sembra heat_transfer ma usa i default.
    """
    key = (template or "").strip()
    if not key:
        return config
    builder = TEMPLATES.get(key)
    if builder is None:
        raise ValueError(
            f"Template sconosciuto: {template!r} (ammessi: {', '.join(sorted(TEMPLATES))})"
        )
    builder(config)
    return config
