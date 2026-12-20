"""Copia worker delle costanti condivise (vedi backend/app/constants.py).

Un test di parità controlla che le due copie restino identiche: le immagini
API e worker sono separate, quindi il file è duplicato di proposito.
"""

ALLOWED_SOLVERS = {
    "simpleFoam",
    "pimpleFoam",
    "interFoam",
    "pisoFoam",
    "icoFoam",
    "rhoSimpleFoam",
    "rhoPimpleFoam",
    "buoyantSimpleFoam",
    "buoyantPimpleFoam",
}

TERMINAL_COMMANDS = {
    "ls": "Lista i file del caso",
    "pwd": "Mostra il percorso di lavoro corrente",
    "foamInfo": "Informazioni sull'installazione OpenFOAM",
    "checkMesh": "Verifica la qualita' della mesh",
    "foamToVTK": "Esporta l'ultimo timestep in VTK",
}

TERMINAL_ARGV = {
    "ls": ["ls", "-lah"],
    "pwd": ["pwd"],
    "foamInfo": ["foamInfo"],
    "checkMesh": ["checkMesh"],
    "foamToVTK": ["foamToVTK", "-latestTime"],
}
