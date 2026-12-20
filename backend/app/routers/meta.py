from fastapi import APIRouter

from app import resources
from app.config import settings
from app.constants import (
    ALLOWED_SOLVERS,
    PATCH_2D,
    PATCH_BASE,
    PATCH_STL_MESHERS,
    TERMINAL_COMMANDS,
)

router = APIRouter(tags=["meta"])


@router.get("")
def meta():
    """Contratto unico per la UI: solver, comandi terminale, estensioni."""
    return {
        "solvers": sorted(ALLOWED_SOLVERS),
        "terminal_commands": TERMINAL_COMMANDS,
        "geometry_extensions": sorted(settings.allowed_geometry_ext_list),
        "patch_rules": {
            "base": list(PATCH_BASE),
            "two_d": list(PATCH_2D),
            "stl_meshers": list(PATCH_STL_MESHERS),
        },
    }


@router.get("/resources")
def system_resources():
    """Monitoraggio risorse della macchina: CPU (core e package), RAM, GPU, disco.

    Usato dalla Dashboard; i valori non disponibili (es. temperatura o
    potenza di una scheda senza sensori) sono ``null``.
    """
    return resources.snapshot()
