import json
import shutil
import tempfile
import zipfile
from pathlib import Path

import anyio
from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask

from app.config import settings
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
        raise HTTPException(status_code=404, detail="Caso non trovato")

    return case_dir


@router.get("/{case_id}/list")
def list_files(case_id: str, prefix: str = "", exclude: str = ""):
    """Elenco file del caso. ``prefix`` (es. constant/triSurface) limita la
    ricerca a una sottocartella: senza, un caso con migliaia di file VTK
    veniva scandito per intero solo per trovare un STL."""
    case_dir = case_dir_or_404(case_id)
    root = safe_join(case_dir, prefix) if prefix else case_dir
    excluded = [x.strip() for x in exclude.split(",") if x.strip()]
    files = []

    for p in sorted(root.rglob("*")) if root.is_dir() else []:
        if not p.is_file():
            continue
        rel = str(p.relative_to(case_dir))
        if any(part in rel.split("/") or rel.startswith(part) for part in excluded):
            continue
        files.append({
            "path": rel,
            "size": p.stat().st_size,
        })

    return {
        "case_id": case_id,
        "files": files,
    }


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

    if target.suffix.lower() in {".stl", ".obj"}:
        if target.suffix.lower() not in settings.allowed_geometry_ext_list:
            raise HTTPException(status_code=400, detail="Estensione geometria non consentita")

    target.parent.mkdir(parents=True, exist_ok=True)

    max_bytes = settings.max_upload_mb * 1024 * 1024
    size = 0

    try:
        # lock del caso tenuto per tutta la scrittura: un job non puo'
        # partire a meta' upload. Il TTL viene rinnovato a ogni chunk, perche'
        # un file da 2 GB impiega minuti e scadrebbe in mezzo.
        with case_write_lock(case_id) as lock, target.open("wb") as out:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)

                if size > max_bytes:
                    raise HTTPException(status_code=413, detail="File troppo grande")

                # Offload disk I/O to thread pool to avoid blocking the event loop
                await _write_chunk_to_disk(out, chunk)
                lock.refresh()
    except HTTPException:
        target.unlink(missing_ok=True)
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
        target.unlink(missing_ok=True)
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
        raise HTTPException(status_code=404, detail="File non trovato")

    return FileResponse(target)


@router.delete("/{case_id}/delete/{rel_path:path}")
def delete_file(case_id: str, rel_path: str):
    case_dir = case_dir_or_404(case_id)
    target = safe_join(case_dir, rel_path)

    # ponytail: rel_path="." risolve a case_dir stessa -> rmtree cancella
    # l'intero caso bypassando l'endpoint dedicato DELETE /cases/{id}.
    if target == case_dir:
        raise HTTPException(status_code=400, detail="Non puoi cancellare la radice del caso")

    if not target.exists():
        raise HTTPException(status_code=404, detail="File non trovato")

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
        raise HTTPException(status_code=404, detail="File non trovato")

    if target.stat().st_size > 2 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="File troppo grande per l'editor")

    return {
        "path": rel_path,
        "content": target.read_text(errors="ignore"),
    }


@router.put("/{case_id}/text/{rel_path:path}")
def save_text_file(case_id: str, rel_path: str, payload: TextFileSave):
    case_dir = case_dir_or_404(case_id)
    target = safe_join(case_dir, rel_path)

    if Path(rel_path).name == UI_STATE_FILE:
        write_text_atomic(target, payload.content)
    elif Path(rel_path).name == "config.json":
        # valida prima di scrivere: un config.json invalido farebbe fallire
        # il worker in modo criptico.
        try:
            CaseConfig(**json.loads(payload.content))
        except Exception as exc:
            raise HTTPException(status_code=422, detail=f"config.json non valido: {exc}")
        with case_write_lock(case_id):
            write_text_atomic(target, payload.content)
    else:
        with case_write_lock(case_id):
            write_text_atomic(target, payload.content)

    return {
        "status": "saved",
        "path": rel_path,
    }


@router.get("/{case_id}/download-all")
def download_all(case_id: str):
    case_dir = case_dir_or_404(case_id)

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".zip")
    tmp.close()

    SKIP_DIRS = {"VTK", "processor0", "processor1", "processor2", "processor3"}
    with zipfile.ZipFile(tmp.name, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in case_dir.rglob("*"):
            if not p.is_file():
                continue
            rel = p.relative_to(case_dir)
            if any(part in SKIP_DIRS for part in rel.parts):
                continue
            if rel.parts and rel.parts[0] == "postProcessing" and rel.name.startswith("thumb_"):
                continue
            zf.write(p, rel)

    return FileResponse(
        tmp.name,
        filename=f"{case_id}.zip",
        # ponytail: senza background delete ogni download-all lascia uno zip
        # orfano in /tmp. Su un'app che gira mesi, disco pieno garantito.
        background=BackgroundTask(lambda: Path(tmp.name).unlink(missing_ok=True)),
    )
