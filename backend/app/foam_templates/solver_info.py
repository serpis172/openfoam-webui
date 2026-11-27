"""Classificazione dei solver OpenFOAM supportati.

Non e' una whitelist di sicurezza (quella resta ALLOWED_SOLVERS in
app/models.py e worker/tasks.py): dice solo a quale famiglia appartiene un
solver, per scegliere algoritmo, termodinamica e campi da generare. Un
solver non elencato si comporta come il caso generico (PIMPLE, non buoyant,
non comprimibile).

Modulo separato per evitare un import circolare: templates_generator.py
importa da foam_templates/, quindi foam_templates/ non puo' importare da
templates_generator.py.
"""

# ponytail: "SIMPLE if solver=='simpleFoam' else PIMPLE" era sbagliato
# per metà della whitelist - rhoSimpleFoam/buoyantSimpleFoam sono
# steady-state (SIMPLE) esattamente come simpleFoam, ma finivano con un
# blocco PIMPLE nel fvSolution (nome algoritmo sbagliato, il solver si
# sarebbe rifiutato di leggere il dict all'avvio).
STEADY_STATE_SOLVERS = {"simpleFoam", "rhoSimpleFoam", "buoyantSimpleFoam"}
# Solver transient con algoritmo PISO puro (non PIMPLE): scrivere un blocco
# PIMPLE al loro posto produce un fvSolution che il solver non sa leggere.
PISO_SOLVERS = {"pisoFoam", "icoFoam"}
BUOYANT_SOLVERS = {"buoyantSimpleFoam", "buoyantPimpleFoam"}
COMPRESSIBLE_SOLVERS = {
    "rhoSimpleFoam",
    "rhoPimpleFoam",
    "buoyantSimpleFoam",
    "buoyantPimpleFoam",
}


def solver_algorithm(solver: str) -> str:
    if solver in STEADY_STATE_SOLVERS:
        return "SIMPLE"
    if solver in PISO_SOLVERS:
        return "PISO"
    return "PIMPLE"


def is_buoyant(solver: str) -> bool:
    return solver in BUOYANT_SOLVERS


def is_compressible(solver: str) -> bool:
    return solver in COMPRESSIBLE_SOLVERS
