"""Scritture atomiche dei file di stato (case.json, config.json).

``Path.write_text`` tronca e riscrive: una ``GET /api/cases/{id}`` o una
``GET /api/jobs/case/{id}/runs`` che arriva nel mezzo legge JSON troncato e
finisce in 500. Scrivere su un file temporaneo nella stessa cartella e
sostituirlo con ``os.replace`` rende la sostituzione atomica: chi legge vede
la versione vecchia o quella nuova, mai una via di mezzo.
"""
import os
import tempfile
from pathlib import Path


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
