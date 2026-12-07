"""Lettura e scrittura dei file di stato (case.json, config.json, report).

``Path.write_text`` tronca e riscrive: una ``GET /api/cases/{id}`` o una
``GET /api/jobs/case/{id}/runs`` che arriva nel mezzo legge JSON troncato e
finisce in 500. Scrivere su un file temporaneo nella stessa cartella e
sostituirlo con ``os.replace`` rende la sostituzione atomica: chi legge vede
la versione vecchia o quella nuova, mai una via di mezzo.

La stessa protezione serve in lettura: i report li scrivono il worker e le
versioni precedenti di questo codice (o un processo interrotto a meta'
scrittura) possono lasciare un JSON invalido su disco. ``read_json_or_500``
trasforma quel caso in un 500 con un messaggio leggibile invece di un
``JSONDecodeError`` che risale dal punto piu' profondo.
"""
import json
import logging
import os
import tempfile
from pathlib import Path

from fastapi import HTTPException

logger = logging.getLogger(__name__)


def read_json_or_500(path: Path, what: str) -> dict:
    """JSON di stato letto dal disco, o 500 con messaggio generico.

    Il dettaglio dell'eccezione (percorso su disco, offset) resta nei log:
    al client basta sapere quale file e' illeggibile.
    """
    try:
        data = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        logger.exception("%s non leggibile (%s): %s", what, path, exc)
        raise HTTPException(status_code=500, detail=f"{what} non leggibile") from exc

    if not isinstance(data, dict):
        raise HTTPException(status_code=500, detail=f"{what} non e' un oggetto JSON")
    return data


def write_text_atomic(path: Path, content: str) -> None:
    """Scrive ``content`` in ``path`` in modo atomico (stesso filesystem)."""
    path.parent.mkdir(parents=True, exist_ok=True)

    fd, tmp_name = tempfile.mkstemp(
        dir=str(path.parent), prefix=f".{path.name}.", suffix=".tmp"
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    except BaseException:
        Path(tmp_name).unlink(missing_ok=True)
        raise
