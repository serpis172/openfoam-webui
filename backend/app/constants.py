"""Valori condivisi tra API, worker e UI.

Fonte unica per l'API: ``/api/meta`` li espone alla UI, così la Dashboard non
ha più una whitelist di solver sua. Il worker tiene la stessa lista in
``worker/constants.py`` (immagine separata): un test di parità fallisce se
le due copie divergono.
"""

ALLOWED_SOLVERS = {
    "simpleFoam", "pimpleFoam", "interFoam", "pisoFoam", "icoFoam",
    "rhoSimpleFoam", "rhoPimpleFoam", "buoyantSimpleFoam", "buoyantPimpleFoam",
}

TERMINAL_COMMANDS = {
    "ls": "Lista i file del caso",
    "pwd": "Mostra il percorso di lavoro corrente",
    "foamInfo": "Informazioni sull'installazione OpenFOAM",
    "checkMesh": "Verifica la qualita' della mesh",
    "foamToVTK": "Esporta l'ultimo timestep in VTK",
}

# Argv completo consentito nel worker (stessa chiave di TERMINAL_COMMANDS).
TERMINAL_ARGV = {
    "ls": ["ls", "-lah"],
    "pwd": ["pwd"],
    "foamInfo": ["foamInfo"],
    "checkMesh": ["checkMesh"],
    "foamToVTK": ["foamToVTK", "-latestTime"],
}
