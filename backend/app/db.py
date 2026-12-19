"""Database relazionale per i metadati (SQLite, Fase B del 16° ciclo).

ADR: SQLite su ``DATA_ROOT/webui.db`` come indice/metadati relazionali per
installazioni single-host; PostgreSQL solo se servira' il multi-istanza.
Redis resta per coda, lock, sessioni e Pub/Sub. I file ``case.json`` restano
la fonte di verita' e il fallback: ogni funzione qui e' best-effort e, se il
DB non e' disponibile (``DATABASE_ENABLED=false`` o errore), il chiamante
continua sul filesystem come prima.

Tabelle:
- ``cases(id, data, updated_at, mtime_ns, size)`` — un JSON per caso;
- ``runs(job_id, case_id, kind, status, data)`` — storico run indicizzato;
- ``job_index(job_id, case_id)`` — job -> caso (sostituisce la scansione).
"""

import json
import sqlite3
import threading
from pathlib import Path

from app.config import settings

_lock = threading.Lock()

SCHEMA = """
CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT,
    mtime_ns INTEGER,
    size INTEGER
);
CREATE TABLE IF NOT EXISTS runs (
    job_id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    kind TEXT,
    status TEXT,
    data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_case ON runs(case_id);
CREATE TABLE IF NOT EXISTS job_index (
    job_id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL
);
"""


def path() -> Path:
    raw = settings.database_path.strip()
    return Path(raw) if raw else settings.data_root / "webui.db"


def enabled() -> bool:
    return bool(settings.database_enabled)


def _connect() -> sqlite3.Connection:
    db_file = path()
    db_file.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_file), timeout=5.0)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=5000")
    conn.executescript(SCHEMA)
    return conn


def reset() -> None:
    """Chiude nulla ma rimuove il file DB (usato dai test)."""
    with _lock:
        db_file = path()
        for suffix in ("", "-wal", "-shm"):
            target = Path(str(db_file) + suffix)
            target.unlink(missing_ok=True)


def init() -> bool:
    """Crea schema e tabelle. False se il DB non e' utilizzabile."""
    if not enabled():
        return False
    try:
        with _lock, _connect():
            pass
        return True
    except (sqlite3.Error, OSError):
        return False


def _case_stamp(case_dir: Path) -> tuple[int | None, int | None]:
    try:
        st = (case_dir / "case.json").stat()
        return st.st_mtime_ns, st.st_size
    except OSError:
        return None, None


def upsert_case(case_id: str, meta: dict, case_dir: Path | None = None) -> bool:
    """Scrive/aggiorna caso, storico run e indice job (dual write)."""
    if not enabled() or not case_id or not isinstance(meta, dict):
        return False
    directory = case_dir or (settings.cases_root / case_id)
    mtime_ns, size = _case_stamp(directory)
    try:
        data = json.dumps(meta)
        with _lock, _connect() as conn:
            conn.execute(
                "INSERT INTO cases(id, data, updated_at, mtime_ns, size) VALUES(?,?,?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET data=excluded.data, "
                "updated_at=excluded.updated_at, mtime_ns=excluded.mtime_ns, size=excluded.size",
                (case_id, data, meta.get("updated_at"), mtime_ns, size),
            )
            conn.execute("DELETE FROM runs WHERE case_id=?", (case_id,))
            for entry in meta.get("runs") or []:
                if not isinstance(entry, dict) or not entry.get("job_id"):
                    continue
                job_id = entry["job_id"]
                conn.execute(
                    "INSERT INTO runs(job_id, case_id, kind, status, data) VALUES(?,?,?,?,?) "
                    "ON CONFLICT(job_id) DO UPDATE SET case_id=excluded.case_id, "
                    "kind=excluded.kind, status=excluded.status, data=excluded.data",
                    (job_id, case_id, entry.get("kind"), entry.get("status"), json.dumps(entry)),
                )
                conn.execute(
                    "INSERT INTO job_index(job_id, case_id) VALUES(?,?) "
                    "ON CONFLICT(job_id) DO UPDATE SET case_id=excluded.case_id",
                    (job_id, case_id),
                )
        return True
    except (sqlite3.Error, OSError, TypeError, ValueError):
        return False


def delete_case(case_id: str) -> bool:
    if not enabled() or not case_id:
        return False
    try:
        with _lock, _connect() as conn:
            conn.execute("DELETE FROM cases WHERE id=?", (case_id,))
            conn.execute("DELETE FROM runs WHERE case_id=?", (case_id,))
            conn.execute("DELETE FROM job_index WHERE case_id=?", (case_id,))
        return True
    except (sqlite3.Error, OSError):
        return False


def index_job(job_id: str, case_id: str) -> bool:
    if not enabled() or not job_id or not case_id:
        return False
    try:
        with _lock, _connect() as conn:
            conn.execute(
                "INSERT INTO job_index(job_id, case_id) VALUES(?,?) "
                "ON CONFLICT(job_id) DO UPDATE SET case_id=excluded.case_id",
                (job_id, case_id),
            )
        return True
    except (sqlite3.Error, OSError):
        return False


def remove_job(job_id: str) -> bool:
    if not enabled() or not job_id:
        return False
    try:
        with _lock, _connect() as conn:
            conn.execute("DELETE FROM job_index WHERE job_id=?", (job_id,))
            conn.execute("DELETE FROM runs WHERE job_id=?", (job_id,))
        return True
    except (sqlite3.Error, OSError):
        return False


def lookup_job_case(job_id: str) -> str | None:
    if not enabled() or not job_id:
        return None
    try:
        with _lock, _connect() as conn:
            row = conn.execute(
                "SELECT case_id FROM job_index WHERE job_id=?", (job_id,)
            ).fetchone()
        return row[0] if row else None
    except (sqlite3.Error, OSError):
        return None


def get_case(case_id: str) -> dict | None:
    if not enabled() or not case_id:
        return None
    try:
        with _lock, _connect() as conn:
            row = conn.execute("SELECT data FROM cases WHERE id=?", (case_id,)).fetchone()
        return json.loads(row[0]) if row else None
    except (sqlite3.Error, OSError, json.JSONDecodeError):
        return None


def list_runs(case_id: str) -> list[dict] | None:
    if not enabled() or not case_id:
        return None
    try:
        with _lock, _connect() as conn:
            rows = conn.execute(
                "SELECT data FROM runs WHERE case_id=? ORDER BY rowid", (case_id,)
            ).fetchall()
        return [json.loads(r[0]) for r in rows]
    except (sqlite3.Error, OSError, json.JSONDecodeError):
        return None


def list_cases(case_root: Path | None = None) -> dict[str, dict] | None:
    """Metadati dei casi dal DB, senza rileggere i case.json invariati.

    Confronta (mtime_ns, size) di ``case.json``: se il file e' cambiato
    (worker o scrittura esterna) lo rilegge e aggiorna il DB; se la cartella
    non esiste piu' rimuove la riga. ``None`` se il DB non e' disponibile.
    """
    if not enabled():
        return None
    root = case_root or settings.cases_root
    try:
        with _lock, _connect() as conn:
            rows = conn.execute("SELECT id, data, mtime_ns, size FROM cases").fetchall()
    except (sqlite3.Error, OSError):
        return None

    stored = {r[0]: (r[1], r[2], r[3]) for r in rows}
    dirs = {p.name for p in root.iterdir() if p.is_dir()} if root.exists() else set()

    for cid in list(stored):
        if cid not in dirs:
            delete_case(cid)
            stored.pop(cid, None)

    result: dict[str, dict] = {}
    for cid in dirs:
        meta_file = root / cid / "case.json"
        if not meta_file.exists():
            continue
        mtime_ns, size = _case_stamp(root / cid)
        row = stored.get(cid)
        if row is not None and row[1] == mtime_ns and row[2] == size:
            try:
                meta = json.loads(row[0])
            except json.JSONDecodeError:
                meta = None
            if isinstance(meta, dict):
                result[cid] = meta
                continue
        try:
            meta = json.loads(meta_file.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(meta, dict):
            result[cid] = meta
            upsert_case(cid, meta, root / cid)
    return result


def import_cases(case_root: Path | None = None) -> int:
    """Import idempotente da case.json: due esecuzioni non duplicano nulla."""
    if not enabled():
        return 0
    root = case_root or settings.cases_root
    if not root.exists():
        return 0
    count = 0
    for case_dir in sorted(p for p in root.iterdir() if p.is_dir()):
        meta_file = case_dir / "case.json"
        if not meta_file.exists():
            continue
        try:
            meta = json.loads(meta_file.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(meta, dict) and upsert_case(case_dir.name, meta, case_dir):
            count += 1
    return count
