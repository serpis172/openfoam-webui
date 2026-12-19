from fastapi import APIRouter

from app import resources
from app.config import settings
from app.constants import ALLOWED_SOLVERS, TERMINAL_COMMANDS

router = APIRouter(tags=["meta"])


@router.get("")
def meta():
    """Contratto unico per la UI: solver, comandi terminale, estensioni."""
    return {
        "solvers": sorted(ALLOWED_SOLVERS),
        "terminal_commands": TERMINAL_COMMANDS,
        "geometry_extensions": sorted(settings.allowed_geometry_ext_list),
    }


@router.get("/resources")
def system_resources():
    """Monitoraggio risorse della macchina: CPU (core e package), RAM, GPU, disco.

    Usato dalla Dashboard; i valori non disponibili (es. temperatura o
    potenza di una scheda senza sensori) sono ``null``.
    """
    return resources.snapshot()
