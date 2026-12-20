import json
import os
import re
import shutil
import tempfile
import zipfile
from pathlib import Path

import anyio
from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel

from app.config import settings
from app.errors import ApiError
from app.fsutil import write_text_atomic
from app.models import CaseConfig
from app.routers.jobs import case_write_lock
from app.security import safe_join, sanitize_filename, validate_case_id

router = APIRouter(tags=["files"])

# Stato della UI salvato accanto a config.json (vedi
# frontend/src/hooks/useProjectPersistence.ts). OpenFOAM non lo legge mai,
# quindi resta scrivibile anche con un job in corso: bloccarlo romperebbe
# solo l'autosave del wizard mentre la simulazione gira.
UI_STATE_FILE = "ui_state.json"


class TextFileSave(BaseModel):
    content: str


def case_dir_or_404(case_id: str) -> Path:
    validate_case_id(case_id)
    case_dir = safe_join(settings.cases_root, case_id)

    if not case_dir.exists():
        raise ApiError(404, "case.not_found", "Caso non trovato")

    return case_dir


def _is_excluded(rel: str, excluded: list[str]) -> bool:
    return any(part in rel.split("/") or rel.startswith(part) for part in excluded)


@router.get("/{case_id}/list")
def list_files(case_id: str, prefix: str = "", exclude: str = "", depth: int = 0):
    """Elenco file del caso. ``prefix`` (es. constant/triSurface) limita la
    ricerca a una sottocartella, ``exclude`` (es. VTK,processor) scarta
    cartelle intere senza scendere a camminarle, ``depth`` (0 = tutta la
    profondita') limita i livelli sotto ``prefix``."""
    case_dir = case_dir_or_404(case_id)
    root = safe_join(case_dir, prefix) if prefix else case_dir
    excluded = [x.strip() for x in exclude.split(",") if x.strip()]
    files = []

    if root.is_dir():
        for dirpath, dirnames, filenames in os.walk(root):
            rel_dir = Path(dirpath).relative_to(case_dir)
            at_root = rel_dir == Path(".")
            rel_txt = "" if at_root else rel_dir.as_posix()
            level = (
                0 if at_root else len(rel_dir.parts) - (len(Path(prefix).parts) if prefix else 0)
            )
            if depth > 0 and level >= depth:
                dirnames[:] = []
                continue
            # potare le cartelle escluse qui evita di leggere migliaia di
            # file VTK solo per scartarli dopo
            dirnames[:] = sorted(
                d
                for d in dirnames
                if not _is_excluded(d if at_root else f"{rel_txt}/{d}", excluded)
            )
            for name in sorted(filenames):
                rel = name if at_root else f"{rel_txt}/{name}"
                if _is_excluded(rel, excluded):
                    continue
                files.append(
                    {
                        "path": rel,
                        "size": (Path(dirpath) / name).stat().st_size,
                    }
                )

    files.sort(key=lambda f: f["path"])
    return {
        "case_id": case_id,
        "files": files,
    }


def _tree_bytes(path: Path) -> int:
    total = 0
    try:
        for dirpath, _dirnames, filenames in os.walk(path):
            for name in filenames:
                try:
                    total += (Path(dirpath) / name).lstat().st_size
                except OSError:
                    continue
    except OSError:
        pass
    return total


async def _write_chunk_to_disk(out, chunk: bytes) -> None:
    """Scrive un chunk sul file handle gia' aperto, in un thread pool.

    ponytail: la prima versione apriva il file in append mode *dentro*
    questa funzione, quindi ogni chunk da 1MB faceva un open+seek-a-EOF+
    close separato - per un upload da 2GB sono ~2000 cicli di apertura
    file invece di uno solo. Qui il file handle si apre una volta sola nel
    chiamante e viene passato gia' aperto; questa funzione offload solo la
    write vera e propria sul thread pool.
    """
    await anyio.to_thread.run_sync(out.write, chunk)


@router.post("/{case_id}/upload/{rel_path:path}")
async def upload_file(case_id: str, rel_path: str, file: UploadFile = File(...)):
    """Upload a file to a case directory with async I/O operations.

    Security notes (S3 hardening):
    - File writes are offloaded to a thread pool via anyio.to_thread.run_sync()
      to prevent blocking the uvicorn event loop during disk I/O.
    - Maximum file size is enforced via settings.max_upload_mb.
    - File paths are validated with safe_join() to prevent directory traversal.
    - Geometry extensions are validated against settings.allowed_geometry_ext_list.
    """
    case_dir = case_dir_or_404(case_id)
    # un upload puo' sovrascrivere un qualsiasi file del caso (STL, dict,
    # campi 0/*): sotto un solver in corso e' la stessa corruzione che il
    # lock su POST /config esiste per evitare. Il lock si tiene per tutta la
    # scrittura (vedi sotto), non solo per il controllo iniziale.
    rel_path = rel_path.strip()
    filename = sanitize_filename(file.filename or "upload.bin")

    if rel_path.endswith("/") or rel_path == "":
        rel_path = rel_path + filename

    target = safe_join(case_dir, rel_path)

    # I metadati del caso non sono modificabili tramite l'API dei file: un
    # utente con cui il caso e' condiviso potrebbe altrimenti diventare
    # proprietario o cancellare case.json. config.json non si carica via
    # upload: ha un percorso dedicato che lo valida con CaseConfig.
    if target == case_dir / "case.json":
        raise ApiError(403, "file.readonly", "case.json non è modificabile da questo endpoint")
    if target.name == "config.json":
        raise ApiError(
            400,
            "config.readonly",
            "Upload di config.json non consentito: usa PUT .../text/config.json",
        )

    # Le geometrie stanno in constant/triSurface: qui vale la whitelist di
    # estensioni (prima .step o altri formati passavano perche' il controllo
    # guardava solo .stl/.obj).
    if "triSurface" in target.relative_to(case_dir).parts:
        if target.suffix.lower() not in settings.allowed_geometry_ext_list:
            raise ApiError(400, "geometry.extension", "Estensione geometria non consentita")

    target.parent.mkdir(parents=True, exist_ok=True)
    # Un file caricato perde i permessi del vecchio se mkstemp crea 0600:
    # il worker gira in un altro processo/utente e deve poterlo leggere.
    try:
        mode = target.stat().st_mode & 0o777
    except FileNotFoundError:
        mode = 0o644

    max_bytes = settings.max_upload_mb * 1024 * 1024
    size = 0
    tmp_path: Path | None = None

    try:
        # lock del caso tenuto per tutta la scrittura: un job non puo'
        # partire a meta' upload. Il TTL viene rinnovato a ogni chunk, perche'
        # un file da 2 GB impiega minuti e scadrebbe in mezzo.
        with case_write_lock(case_id) as lock:
            # Quote (E6): spazio gia' occupato dal caso e dal DATA_ROOT,
            # meno il vecchio file che stiamo sostituendo.
            old_size = target.stat().st_size if target.exists() else 0
            case_used = _tree_bytes(case_dir) - old_size
            total_used = (
                _tree_bytes(settings.data_root) - old_size
                if settings.max_total_storage_mb > 0
                else 0
            )
            case_limit = settings.max_case_storage_mb * 1024 * 1024
            total_limit = settings.max_total_storage_mb * 1024 * 1024

            fd, tmp_name = tempfile.mkstemp(
                dir=str(target.parent), prefix=f".{target.name}.", suffix=".tmp"
            )
            os.close(fd)
            tmp_path = Path(tmp_name)

            try:
                with tmp_path.open("wb") as out:
                    while chunk := await file.read(1024 * 1024):
                        size += len(chunk)

                        if size > max_bytes:
                            raise ApiError(413, "file.too_large", "File troppo grande")
                        if settings.max_case_storage_mb > 0 and case_used + size > case_limit:
                            raise ApiError(
                                507,
                                "storage.quota_exceeded",
                                "Quota di archiviazione del caso superata",
                            )
                        if settings.max_total_storage_mb > 0 and total_used + size > total_limit:
                            raise ApiError(
                                507,
                                "storage.quota_exceeded",
                                "Quota di archiviazione del server superata",
                            )

                        # Offload disk I/O to thread pool to avoid blocking the event loop
                        await _write_chunk_to_disk(out, chunk)
                        lock.refresh()
                    out.flush()
                    os.fsync(out.fileno())
            except HTTPException:
                raise
            except Exception:
                # ponytail: qui prima c'era "raise HTTPException(500, detail=f"...{str(e)}")"
                # che rimandava il messaggio dell'eccezione originale (path su disco,
                # errno, dettagli del filesystem) diretto al client - esattamente
                # quello che il global_exception_handler in main.py esiste per
                # evitare ("Errori API senza output sensibili" nel README). Un
                # semplice "raise" nuda lascia gestire l'errore al handler globale,
                # che logga il dettaglio vero server-side e risponde al client con
                # un messaggio generico.
                raise

            # Sostituzione atomica: il file precedente resta intatto se upload
            # o validazione falliscono a meta' strada. fsync sopra garantisce
            # che il contenuto sia su disco prima del rename.
            os.chmod(tmp_path, mode)
            os.replace(tmp_path, target)
            tmp_path = None
            # Durabilita' del rename della cartella (se supportata).
            try:
                dir_fd = os.open(target.parent, os.O_RDONLY)
                try:
                    os.fsync(dir_fd)
                finally:
                    os.close(dir_fd)
            except OSError:
                pass
    except HTTPException:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise
    except Exception:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)
        raise

    return {
        "status": "uploaded",
        "path": str(target.relative_to(case_dir)),
        "size": size,
    }


@router.get("/{case_id}/download/{rel_path:path}")
def download_file(case_id: str, rel_path: str):
    case_dir = case_dir_or_404(case_id)
    target = safe_join(case_dir, rel_path)

    if not target.exists() or not target.is_file():
        raise ApiError(404, "file.not_found", "File non trovato")

    return FileResponse(target)


@router.delete("/{case_id}/delete/{rel_path:path}")
def delete_file(case_id: str, rel_path: str):
    case_dir = case_dir_or_404(case_id)
    target = safe_join(case_dir, rel_path)

    if target == case_dir / "case.json":
        raise ApiError(403, "file.readonly", "case.json non è cancellabile da questo endpoint")

    # ponytail: rel_path="." risolve a case_dir stessa -> rmtree cancella
    # l'intero caso bypassando l'endpoint dedicato DELETE /cases/{id}.
    if target == case_dir:
        raise ApiError(400, "file.invalid_path", "Non puoi cancellare la radice del caso")

    if not target.exists():
        raise ApiError(404, "file.not_found", "File non trovato")

    # cancellare constant/polyMesh o un dict mentre il worker li usa
    with case_write_lock(case_id):
        if target.is_file():
            target.unlink()
        else:
            shutil.rmtree(target)

    return {
        "status": "deleted",
        "path": rel_path,
    }


@router.get("/{case_id}/text/{rel_path:path}")
def read_text_file(case_id: str, rel_path: str):
    case_dir = case_dir_or_404(case_id)
    target = safe_join(case_dir, rel_path)

    if not target.exists() or not target.is_file():
        raise ApiError(404, "file.not_found", "File non trovato")

    if target.stat().st_size > 2 * 1024 * 1024:
        raise ApiError(413, "file.too_large", "File troppo grande per l'editor")

    return {
        "path": rel_path,
        "content": target.read_text(errors="ignore"),
    }


@router.put("/{case_id}/text/{rel_path:path}")
def save_text_file(case_id: str, rel_path: str, payload: TextFileSave):
    case_dir = case_dir_or_404(case_id)
    target = safe_join(case_dir, rel_path)

    if target == case_dir / "case.json":
        raise ApiError(403, "file.readonly", "case.json non è modificabile da questo endpoint")

    if Path(rel_path).name == UI_STATE_FILE:
        write_text_atomic(target, payload.content)
    elif Path(rel_path).name == "config.json":
        # valida prima di scrivere: un config.json invalido farebbe fallire
        # il worker in modo criptico.
        try:
            CaseConfig(**json.loads(payload.content))
        except Exception as exc:
            raise ApiError(422, "config.invalid", f"config.json non valido: {exc}")
        with case_write_lock(case_id):
            write_text_atomic(target, payload.content)
    else:
        with case_write_lock(case_id):
            write_text_atomic(target, payload.content)

    return {
        "status": "saved",
        "path": rel_path,
    }


_PROCESSOR_DIR_RE = re.compile(r"processor\d+$")


def _is_skipped_dir(name: str) -> bool:
    """Cartelle pesanti che restano fuori dallo ZIP del caso."""
    return name == "VTK" or bool(_PROCESSOR_DIR_RE.match(name))


def _iter_case_files(case_dir: Path):
    """File da mettere nello ZIP, in ordine stabile. Le cartelle pesanti si
    scartano durante la camminata: non vengono proprio aperte."""
    for dirpath, dirnames, filenames in os.walk(case_dir):
        root = Path(dirpath)
        rel_dir = root.relative_to(case_dir)
        dirnames[:] = sorted(d for d in dirnames if not _is_skipped_dir(d))
        for name in sorted(filenames):
            if rel_dir.parts and rel_dir.parts[0] == "postProcessing" and name.startswith("thumb_"):
                continue
            yield root / name, (rel_dir / name).as_posix()


class _ZipOutput:
    """Buffer non seekable per ``zipfile``: lo ZIP esce a pezzi mentre si
    comprime, senza un file temporaneo in /tmp."""

    def __init__(self) -> None:
        self._chunks: list[bytes] = []

    def write(self, data) -> int:
        chunk = bytes(data)
        self._chunks.append(chunk)
        return len(chunk)

    def flush(self) -> None:
        pass

    def drain(self) -> list[bytes]:
        chunks, self._chunks = self._chunks, []
        return chunks


def _stream_zip(case_dir: Path):
    """Genera lo ZIP mentre lo invia: il download parte subito e non lascia
    file temporanei da pulire."""
    out = _ZipOutput()
    zf = zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED)
    try:
        for src_path, rel_path in _iter_case_files(case_dir):
            with zf.open(rel_path, "w") as dst, src_path.open("rb") as src:
                while chunk := src.read(64 * 1024):
                    dst.write(chunk)
                    yield from out.drain()
        zf.close()
        yield from out.drain()
    finally:
        zf.close()


@router.get("/{case_id}/download-all")
def download_all(case_id: str):
    case_dir = case_dir_or_404(case_id)
    return StreamingResponse(
        _stream_zip(case_dir),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{case_id}.zip"'},
    )
