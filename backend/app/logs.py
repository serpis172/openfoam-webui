"""Lettura efficiente della coda dei log (i log del solver possono pesare GB)."""
from pathlib import Path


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
