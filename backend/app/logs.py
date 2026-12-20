"""Lettura efficiente della coda dei log (i log del solver possono pesare GB)."""

from pathlib import Path


def read_tail_text(path: Path, max_bytes: int = 2 * 1024 * 1024) -> str:
    """Ultimi ``max_bytes`` byte del file, come testo.

    Perche': il parser dei residui leggeva il log intero a ogni refresh
    della UI, e un solver long-running puo' scrivere GB di output. Qui la
    lettura e' limitata e la prima riga (tagliata a meta') viene scartata,
    altrimenti un residuo parziale sarebbe un numero sbagliato.
    """
    try:
        with path.open("rb") as fh:
            fh.seek(0, 2)
            size = fh.tell()
            start = max(0, size - max_bytes)
            fh.seek(start)
            data = fh.read()
    except OSError:
        return ""

    text = data.decode("utf-8", errors="ignore")
    if start > 0:
        newline = text.find("\n")
        text = text[newline + 1 :] if newline != -1 else ""
    return text


def tail_lines(path: Path, n: int = 100, block: int = 8192) -> list[str]:
    """Ultime ``n`` righe di un file leggendo solo la fine, non tutto il file."""
    if n <= 0:
        return []
    try:
        with path.open("rb") as fh:
            fh.seek(0, 2)
            pos = fh.tell()
            data = b""
            while pos > 0 and data.count(b"\n") <= n:
                step = min(block, pos)
                pos -= step
                fh.seek(pos)
                data = fh.read(step) + data
    except OSError:
        return []
    lines = data.decode("utf-8", errors="ignore").splitlines()
    return lines[-n:]
