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
import fcntl
import json
import logging
import os
import tempfile
import threading
import time
from contextlib import contextmanager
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


_case_json_lock_local = threading.local()


@contextmanager
def case_json_lock(case_dir, timeout: float = 10.0):
    """Lock su file per serializzare letture/modifiche/scritture di case.json.

    ``case_write_lock`` (Redis) copre solo il processo API e non il worker,
    che gira in un'altra immagine. Un lock su file (fcntl) funziona fra
    processi diversi sulla stessa cartella condivisa (volume Docker), quindi
    e' il punto di serializzazione comune. Usato attorno a ogni
    read-modify-write di case.json.

    Rientrante nello stesso thread: una chiamata annidata (es. write_meta
    dentro un blocco gia' protetto) non ri-acquisisce il file lock.
    """
    directory = Path(case_dir)
    directory.mkdir(parents=True, exist_ok=True)
    key = str(directory.resolve())
    held = getattr(_case_json_lock_local, "held", set())
    if key in held:
        yield
        return

    lock_file = directory / ".case.json.lock"
    fd = os.open(str(lock_file), os.O_CREAT | os.O_RDWR, 0o644)
    try:
        deadline = time.monotonic() + timeout
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except (IOError, OSError):
                if time.monotonic() >= deadline:
                    raise TimeoutError("timeout acquisizione lock case.json")
                time.sleep(0.01)
        held.add(key)
        _case_json_lock_local.held = held
        try:
            yield
        finally:
            held.discard(key)
            _case_json_lock_local.held = held
            try:
                fcntl.flock(fd, fcntl.LOCK_UN)
            except (IOError, OSError):
                pass
    finally:
        os.close(fd)
        try:
            lock_file.unlink()
        except FileNotFoundError:
            pass


# Alias per compatibilita' con nomi possibili usati da test/altre parti.
case_meta_lock = case_json_lock
case_file_lock = case_json_lock
meta_lock = case_json_lock