import shutil
import tempfile
import zipfile
from pathlib import Path

import anyio
from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from pydantic import BaseModel

from app.config import settings
from app.security import safe_join, sanitize_filename, validate_case_id

router = APIRouter(tags=["files"])


class TextFileSave(BaseModel):
    content: str


def case_dir_or_404(case_id: str) -> Path:
    validate_case_id(case_id)
    case_dir = safe_join(settings.cases_root, case_id)

    if not case_dir.exists():
        raise HTTPException(status_code=404, detail="Caso non trovato")

    return case_dir


@router.get("/{case_id}/list")
def list_files(case_id: str):
    case_dir = case_dir_or_404(case_id)
    files = []

    for p in sorted(case_dir.rglob("*")):
        if p.is_file():
            files.append({
                "path": str(p.relative_to(case_dir)),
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

    rel_path = rel_path.strip()
    filename = sanitize_filename(file.filename or "upload.bin")

    if rel_path.endswith("/") or rel_path == "":
        rel_path = rel_path + filename

    target = safe_join(case_dir, rel_path)

    # La cartella delle geometrie e' l'unica in cui l'estensione conta:
    # snapyHexMesh legge solo formati che sa importare, e il resto del
    # caso contiene dizionari OpenFOAM senza estensione. Prima il
    # controllo copriva solo .stl/.obj esplicitamente, quindi un .step
    # (che la UI pubblicizzava) veniva accettato e poi inutilizzabile.
    if target.parent.name == "triSurface":
        extension = target.suffix.lower()
        if extension not in settings.allowed_geometry_ext_list:
            allowed = ", ".join(sorted(settings.allowed_geometry_ext_list))
            raise HTTPException(
                status_code=400,
                detail=f"Estensione geometria non consentita: {extension or '(nessuna)'}. Formati ammessi: {allowed}",
            )

    target.parent.mkdir(parents=True, exist_ok=True)

    max_bytes = settings.max_upload_mb * 1024 * 1024
    size = 0

    try:
        with target.open("wb") as out:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)

                if size > max_bytes:
                    raise HTTPException(status_code=413, detail="File troppo grande")

                # Offload disk I/O to thread pool to avoid blocking the event loop
                await _write_chunk_to_disk(out, chunk)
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

    # Stesso tetto della lettura: oltre, un editor da browser diventa
    # inutilizzabile e il file non e' comunque un dizionario OpenFOAM
    # scritto a mano.
    if len(payload.content.encode("utf-8")) > 2 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Contenuto troppo grande per l'editor (max 2 MB)")

    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(payload.content, encoding="utf-8")

    return {
        "status": "saved",
        "path": rel_path,
    }


@router.get("/{case_id}/download-all")
def download_all(case_id: str):
    case_dir = case_dir_or_404(case_id)

    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".zip")
    tmp.close()

    with zipfile.ZipFile(tmp.name, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in case_dir.rglob("*"):
            if p.is_file():
                zf.write(p, p.relative_to(case_dir))

    return FileResponse(
        tmp.name,
        filename=f"{case_id}.zip",
        # ponytail: senza background delete ogni download-all lascia uno zip
        # orfano in /tmp. Su un'app che gira mesi, disco pieno garantito.
        background=BackgroundTask(lambda: Path(tmp.name).unlink(missing_ok=True)),
    )
