"""Scritture atomiche dei file di stato prodotti dal worker.

``Path.write_text`` tronca e riscrive: il backend che serve
``GET /api/jobs/case/{id}/report`` o ``/mesh-report`` puo' leggere il file a
meta' scrittura, trovare JSON troncato e rispondere 500. Scrivere su un file
temporaneo nella stessa cartella e sostituirlo con ``os.replace`` rende la
sostituzione atomica: chi legge vede la versione vecchia o quella nuova, mai
una via di mezzo.

Stessa funzione di ``backend/app/fsutil.py``: il worker gira in un'immagine
separata e non importa il pacchetto ``app``, quindi il modulo esiste in
entrambi (come ALLOWED_SOLVERS e ALLOWED_TERMINAL_COMMANDS).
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
