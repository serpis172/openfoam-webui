import json
import logging
import shutil
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from app import db, users
from app.cfmesh_domain import read_stl
from app.config import settings
from app.domain_auto import suggest_domain_from_file
from app.errors import ApiError
from app.foam_templates.dicts import FoamGenerationError, generate_case_files
from app.foam_templates.templates import apply_template
from app.fsutil import case_json_lock, read_json_or_500, write_text_atomic
from app.models import CaseConfig, CaseCreate, CaseUpdate
from app.routers.jobs import (
    TERMINAL_RUN_STATUSES,
    _map_run_status,
    _task_state,
    bulk_task_meta,
    cancelled_jobs,
    case_write_lock,
    ensure_case_free,
)
from app.security import current_identity, require_case_owner, safe_join, validate_case_id
from app.stl_geometry import analyse, analyse_stl, write_ascii_stl
from app.stl_geometry import repair as repair_geometry

router = APIRouter(tags=["cases"])

# Cache dei metadati dei casi per la list (P1-2): evita di rileggere ogni
# case.json a ogni richiesta della dashboard. Invalidato su stat (mtime/size)
# e sulle scritture del modulo, cosi' un worker che aggiorna case.json viene
# visto al passaggio successivo.
_case_meta_cache: dict[Path, tuple[tuple, dict]] = {}
_case_meta_cache_lock = threading.Lock()
CASE_METADATA_INDEX_KEY = "case:metadata-index"


def _redis_client():
    try:
        from app.routers import jobs

        return jobs.redis_client()
    except Exception:
        return None


def invalidate_case_meta_cache(case_dir=None) -> None:
    with _case_meta_cache_lock:
        if case_dir is None:
            _case_meta_cache.clear()
        else:
            path = Path(case_dir)
            _case_meta_cache.pop(path, None)


def _case_meta_stamp(meta_file: Path):
    try:
        st = meta_file.stat()
    except OSError:
        return None
    return (st.st_ino, st.st_mtime_ns, st.st_size)


def load_case_meta(case_dir: Path) -> dict | None:
    """Legge case.json con cache per stat: rilegge solo se il file cambia."""
    case_dir = Path(case_dir)
    meta_file = case_dir / "case.json"
    stamp = _case_meta_stamp(meta_file)
    if stamp is None:
        return None
    with _case_meta_cache_lock:
        cached = _case_meta_cache.get(case_dir)
        if cached is not None and cached[0] == stamp:
            return {k: (list(v) if isinstance(v, list) else v) for k, v in cached[1].items()}
    try:
        meta = read_json_or_500(meta_file, "case.json")
    except Exception:
        return None
    with _case_meta_cache_lock:
        _case_meta_cache[case_dir] = (stamp, {k: (list(v) if isinstance(v, list) else v) for k, v in meta.items()})
    # aggiorna l'indice Redis (best effort)
    try:
        index_case_metadata(case_dir.name, meta)
    except Exception:
        pass
    return meta


def index_case_metadata(case_id: str, meta: dict) -> None:
    client = _redis_client()
    if client is None or not case_id or not isinstance(meta, dict):
        return
    try:
        client.hset(CASE_METADATA_INDEX_KEY, case_id, json.dumps(meta))
    except Exception:
        pass


def remove_case_metadata(case_id: str) -> None:
    client = _redis_client()
    if client is None or not case_id:
        return
    try:
        client.hdel(CASE_METADATA_INDEX_KEY, case_id)
    except Exception:
        pass


def lookup_case_metadata(case_id: str) -> dict | None:
    client = _redis_client()
    if client is None or not case_id:
        return None
    try:
        raw = client.hget(CASE_METADATA_INDEX_KEY, case_id)
    except Exception:
        return None
    if not raw:
        return None
    try:
        data = json.loads(raw.decode() if isinstance(raw, (bytes, bytearray)) else raw)
    except (json.JSONDecodeError, TypeError):
        return None
    return data if isinstance(data, dict) else None


def list_indexed_case_metadata() -> dict[str, dict]:
    client = _redis_client()
    if client is None:
        return {}
    try:
        raw = client.hgetall(CASE_METADATA_INDEX_KEY)
    except Exception:
        return {}
    out: dict[str, dict] = {}
    for key, value in (raw or {}).items():
        cid = key.decode() if isinstance(key, (bytes, bytearray)) else str(key)
        try:
            data = json.loads(value.decode() if isinstance(value, (bytes, bytearray)) else value)
        except (json.JSONDecodeError, TypeError):
            continue
        if isinstance(data, dict):
            out[cid] = data
    return out


def rebuild_case_metadata_index() -> int:
    if not settings.cases_root.exists():
        return 0
    count = 0
    for p in settings.cases_root.iterdir():
        if not p.is_dir():
            continue
        meta = load_case_meta(p)
        if isinstance(meta, dict):
            index_case_metadata(p.name, meta)
            count += 1
    return count


def case_dir_or_404(case_id: str) -> Path:
    validate_case_id(case_id)
    case_dir = safe_join(settings.cases_root, case_id)

    if not case_dir.exists() or not case_dir.is_dir():
        raise ApiError(404, "case.not_found", "Caso non trovato")

    return case_dir


def read_meta(case_dir: Path) -> dict:
    meta_file = case_dir / "case.json"

    if not meta_file.exists():
        raise ApiError(404, "case.json.missing", "case.json mancante")

    return read_json_or_500(meta_file, "case.json")


def write_meta(case_dir: Path, meta: dict):
    meta["updated_at"] = datetime.now(timezone.utc).isoformat()
    # lista e dettaglio del caso leggono questo file da altre richieste:
    # una scrittura non atomica puo' far leggere JSON troncato (500).
    with case_json_lock(case_dir):
        write_text_atomic(case_dir / "case.json", json.dumps(meta, indent=2))
    db.upsert_case(Path(case_dir).name, meta, Path(case_dir))
    invalidate_case_meta_cache(case_dir)
    try:
        index_case_metadata(Path(case_dir).name, meta)
    except Exception:
        pass


def count_cases() -> int:
    if not settings.cases_root.exists():
        return 0
    return len([p for p in settings.cases_root.iterdir() if p.is_dir()])


@router.post("/")
def create_case(payload: CaseCreate, request: Request):
    if count_cases() >= settings.max_cases:
        raise ApiError(400, "case.max_reached", "Numero massimo di casi raggiunto")

    case_id = uuid.uuid4().hex[:12]
    case_dir = settings.cases_root / case_id

    if case_dir.exists():
        raise ApiError(409, "case.exists", "Caso già esistente")

    case_dir.mkdir(parents=True)

    now = datetime.now(timezone.utc).isoformat()
    identity = current_identity(request)
    owner = None if identity.get("source") == "anonymous" else identity.get("username")

    meta = {
        "id": case_id,
        "name": payload.name,
        "solver": payload.solver,
        "description": payload.description,
        "template": payload.template,
        "owner": owner,
        "shared_with": [],
        "created_at": now,
        "updated_at": now,
        "last_job_id": None,
    }

    config = CaseConfig()
    try:
        apply_template(config, payload.template)
    except ValueError as exc:
        raise ApiError(422, "template.invalid", str(exc))
    # il solver esplicito nella richiesta vince sul template (il vecchio
    # client manda sempre quello del template, i test mandano simpleFoam)
    if payload.template not in ("", "heat_transfer", "transient"):
        config.physics.solver = payload.solver
    config.mesh.processors = settings.default_processors

    for d in ["0", "constant", "system", "constant/triSurface", "postProcessing"]:
        (case_dir / d).mkdir(parents=True, exist_ok=True)

    generate_case_files(case_dir, config, meta)

    # allinea i metadati (il solver puo' cambiare) e aggiorna cache/indice
    try:
        meta = json.loads((case_dir / "case.json").read_text())
    except Exception:
        pass
    invalidate_case_meta_cache(case_dir)
    db.upsert_case(case_id, meta, case_dir)
    try:
        index_case_metadata(case_id, meta)
    except Exception:
        pass

    # ponytail: prima ritornava una shape diversa da GET /cases/{id}
    # (case_id invece di id, senza updated_at/description/last_job_id).
    # Il frontend leggeva data.id dopo la creazione e trovava sempre
    # undefined -> navigava su /projects/undefined. Stessa risorsa,
    # stessa shape di meta, sempre.
    return meta


@router.get("/")
def list_cases(
    request: Request,
    q: str = Query("", description="Cerca per nome"),
    solver: str = Query("", description="Filtra per solver"),
    status: str = Query("", description="Filtra per stato: draft (mai eseguito) o ready (ha una run)"),
    updated_after: str = Query("", description="Solo casi aggiornati dopo questa data ISO 8601"),
    page: int = Query(1, ge=1),
    size: int = Query(20, ge=1, le=100),
):
    items = []

    if not settings.cases_root.exists():
        return {"items": [], "total": 0, "page": page, "size": size}

    # Fase B (16° ciclo): con SQLite disponibile la lista legge i metadati
    # dal DB; ``db.list_cases`` rilegge solo i case.json il cui stat e'
    # cambiato. Senza DB si ricade su indice Redis + cache per stat.
    indexed = list_indexed_case_metadata()
    db_cases = db.list_cases(settings.cases_root)
    if db_cases is not None:
        merged = db_cases
        for cid in list(indexed):
            if cid not in merged and not (settings.cases_root / cid).is_dir():
                remove_case_metadata(cid)
    else:
        if not indexed and settings.cases_root.exists():
            rebuild_case_metadata_index()
            indexed = list_indexed_case_metadata()

        case_dirs = [p for p in settings.cases_root.iterdir() if p.is_dir()] if settings.cases_root.exists() else []
        all_ids = set(indexed) | {p.name for p in case_dirs}

        # rimuove voci di casi cancellati
        for cid in list(indexed):
            if not (settings.cases_root / cid).is_dir():
                del indexed[cid]
                remove_case_metadata(cid)

        merged = {}
        for cid in all_ids:
            p = settings.cases_root / cid
            if not p.is_dir():
                remove_case_metadata(cid)
                continue
            meta = load_case_meta(p)
            if not isinstance(meta, dict):
                meta = indexed.get(cid)
            if not isinstance(meta, dict):
                continue
            merged[cid] = meta
            try:
                index_case_metadata(cid, meta)
            except Exception:
                pass

    for cid, meta in merged.items():
        p = settings.cases_root / cid
        if not p.is_dir():
            continue

        if q and q.lower() not in meta.get("name", "").lower():
            continue

        if solver and meta.get("solver") != solver:
            continue

        # Lo stato del progetto non e' salvato: si deriva da last_job_id,
        # come fa normalizeProject nel frontend. Cosi' filtro e card
        # mostrano lo stesso valore.
        project_status = "ready" if meta.get("last_job_id") else "draft"
        if status and project_status != status:
            continue

        if updated_after:
            # created_at/updated_at sono ISO 8601 UTC: il confronto
            # lessicografico coincide con quello cronologico.
            if meta.get("updated_at", "") < updated_after:
                continue

        identity = current_identity(request)
        if identity.get("role") != "admin":
            username = identity.get("username")
            owner = meta.get("owner")
            shared = meta.get("shared_with") or []
            if owner is not None and owner != username and username not in shared:
                continue

        item = dict(meta)
        item["status"] = project_status
        item["has_thumbnail"] = (p / "postProcessing" / "thumb_p.png").exists()
        items.append(item)

    # ponytail: prima ordinava sorted(iterdir(), reverse=True), cioe' per
    # nome cartella (uuid esadecimale) al contrario - un ordine sostanzialmente
    # casuale, non "piu' recenti prima" come la Dashboard lascia intendere.
    # created_at e' una stringa ISO 8601, l'ordinamento lessicografico
    # coincide con quello cronologico.
    items.sort(key=lambda m: m.get("created_at", ""), reverse=True)

    total = len(items)
    start = (page - 1) * size
    end = start + size

    return {
        "items": items[start:end],
        "total": total,
        "page": page,
        "size": size,
    }


@router.get("/summary")
def cases_summary(request: Request):
    """Riepilogo per la Dashboard: progetti visibili e run in corso.

    Una sola risposta evita che la Dashboard interroghi le run di ogni
    progetto (N+1). Lo stato live viene letto in blocco da Redis; le run
    con esito gia' persistito non vengono toccate.
    """
    listing = list_cases(
        request, q="", solver="", status="", updated_after="", page=1, size=100
    )
    items = listing["items"]
    candidates: list[tuple[dict, dict]] = []
    for meta in items:
        for entry in meta.get("runs") or []:
            if not isinstance(entry, dict) or not entry.get("job_id"):
                continue
            if entry.get("status") in TERMINAL_RUN_STATUSES:
                continue
            candidates.append((meta, entry))

    job_ids = [entry["job_id"] for _, entry in candidates]
    metas = bulk_task_meta(job_ids)
    cancelled = cancelled_jobs(job_ids)
    running = []
    for meta, entry in candidates:
        job_id = entry["job_id"]
        state, info, _done = _task_state(job_id, metas.get(job_id))
        step = info.get("step") if isinstance(info, dict) else None
        status = _map_run_status(
            state, entry.get("kind", "run"), step, cancelled=job_id in cancelled
        )
        if status in ("queued", "preparing", "meshing", "running", "postprocessing"):
            running.append({
                "case_id": meta.get("id"),
                "case_name": meta.get("name", ""),
                "run_id": job_id,
                "kind": entry.get("kind", "run"),
                "status": status,
                "step": step,
                "started_at": entry.get("dispatched_at"),
            })
    running.sort(key=lambda r: r.get("started_at") or "", reverse=True)
    return {"total": listing["total"], "running": running[:10]}


@router.get("/{case_id}/patches")
def get_case_patches(case_id: str):
    """Patch disponibili per questo caso: fonte unica per UI (select BC,
    preset filtrati). Calcolate dalla config salvata, o dal default se il
    caso non ha ancora una config."""
    case_dir = case_dir_or_404(case_id)
    config_file = case_dir / "config.json"
    config = CaseConfig()
    if config_file.exists():
        try:
            raw = read_json_or_500(config_file, "config.json")
            config = CaseConfig(**raw)
        except Exception:
            config = CaseConfig()
    return {"case_id": case_id, "patches": config._available_patches()}


@router.get("/{case_id}")
def get_case(case_id: str):
    case_dir = case_dir_or_404(case_id)
    meta = read_meta(case_dir)

    config_file = case_dir / "config.json"
    config = {}

    if config_file.exists():
        config = json.loads(config_file.read_text())

    return {
        "meta": meta,
        "config": config,
    }


@router.patch("/{case_id}")
def update_case(case_id: str, payload: CaseUpdate, request: Request):
    require_case_owner(request, case_id)
    case_dir = case_dir_or_404(case_id)
    ensure_case_free(case_id)
    with case_json_lock(case_dir):
        meta = read_meta(case_dir)
        if payload.name is not None:
            meta["name"] = payload.name
        if payload.description is not None:
            meta["description"] = payload.description
        write_meta(case_dir, meta)
    return meta


def cleanup_old_cases(now: datetime | None = None, ttl_days: int | None = None) -> list[str]:
    """Cancella i casi non aggiornati da piu' di ``case_ttl_days`` giorni.

    TTL <= 0 disattiva la pulizia. I casi con lock Redis attivo (job in
    corso o scrittura dell'API) e la cartella ``reports`` non vengono mai
    toccati. In caso di dubbio (data illeggibile) si conserva il caso.
    """
    ttl = settings.case_ttl_days if ttl_days is None else ttl_days
    if ttl <= 0 or not settings.cases_root.exists():
        return []

    from app.routers.jobs import case_is_busy

    reference = now or datetime.now(timezone.utc)
    cutoff = reference - timedelta(days=ttl)
    removed: list[str] = []

    for path in settings.cases_root.iterdir():
        if not path.is_dir():
            continue
        meta_file = path / "case.json"
        try:
            meta = json.loads(meta_file.read_text()) if meta_file.exists() else {}
            raw = meta.get("updated_at") or meta.get("created_at") or ""
            stamp = datetime.fromisoformat(raw.replace("Z", "+00:00")) if raw else None
        except (OSError, ValueError, json.JSONDecodeError):
            stamp = None
        if stamp is None:
            continue
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        if stamp >= cutoff:
            continue
        if case_is_busy(path.name):
            continue
        try:
            shutil.rmtree(path)
            removed.append(path.name)
        except OSError as exc:
            logging.warning("Pulizia caso %s fallita: %s", path.name, exc)

    return removed


@router.post("/cleanup")
def cleanup_cases(request: Request, ttl_days: int | None = Query(None, ge=1, description="Eta' minima in giorni (default: CASE_TTL_DAYS)")):
    """Pulizia manuale dei casi vecchi: stessa logica di quella all'avvio."""
    identity = current_identity(request)
    if identity.get("role") != "admin":
        raise ApiError(403, "admin.required", "Solo gli amministratori possono eseguire la pulizia")
    removed = cleanup_old_cases(ttl_days=ttl_days)
    return {"status": "cleaned", "removed": removed, "count": len(removed)}


@router.delete("/{case_id}")
def delete_case(case_id: str, request: Request):
    require_case_owner(request, case_id)
    case_dir = case_dir_or_404(case_id)
    ensure_case_free(case_id)
    shutil.rmtree(case_dir)
    invalidate_case_meta_cache(case_dir)
    remove_case_metadata(case_id)
    db.delete_case(case_id)
    return {"status": "deleted", "case_id": case_id}


@router.post("/{case_id}/clone")
def clone_case(case_id: str, request: Request, new_name: str = Query(..., min_length=1, max_length=120)):
    source = case_dir_or_404(case_id)

    new_id = uuid.uuid4().hex[:12]
    target = settings.cases_root / new_id

    if target.exists():
        raise ApiError(409, "case.exists", "Caso clone già esistente")

    # VTK/ e processor*/ sono risultati: copiarli rende il clone lento e
    # pesante senza dare nulla, e le cartelle dei tempi verrebbero comunque
    # cancellate dalla prima run con clean_start.
    shutil.copytree(source, target, ignore=shutil.ignore_patterns("VTK", "processor*"))

    meta = read_meta(target)
    identity = current_identity(request)
    meta["id"] = new_id
    meta["name"] = new_name
    meta["owner"] = None if identity.get("source") == "anonymous" else identity.get("username")
    meta["shared_with"] = []
    meta["created_at"] = datetime.now(timezone.utc).isoformat()
    meta["last_job_id"] = None
    # lo storico run appartiene al caso originale: nel clone i job_id
    # non esistono piu' (e punterebbero a job di un altro caso)
    meta["runs"] = []
    (target / ".mesh_lock").unlink(missing_ok=True)

    write_meta(target, meta)

    return meta


class ShareRequest(BaseModel):
    users: list[str] = Field(default_factory=list, max_length=100)


@router.put("/{case_id}/share")
def share_case(case_id: str, payload: ShareRequest, request: Request):
    """Sostituisce l'elenco degli utenti con cui il caso e' condiviso.

    Solo proprietario o admin. I nomi devono corrispondere a utenti reali
    (o all'account di bootstrap), cosi' un refuso non crea una condivisione
    fantasma.
    """
    require_case_owner(request, case_id)
    case_dir = case_dir_or_404(case_id)
    meta = read_meta(case_dir)
    owner = meta.get("owner")
    known = {u["username"] for u in users.list_users()}
    known.add((settings.auth_username or "").strip().lower())
    names: list[str] = []
    for raw in payload.users:
        name = users.normalize_username(raw)
        if not name:
            continue
        if name not in known:
            raise ApiError(404, "user.not_found", f"Utente non trovato: {name}")
        if name != owner and name not in names:
            names.append(name)
    meta["shared_with"] = sorted(names)
    write_meta(case_dir, meta)
    return meta


@router.post("/{case_id}/config")
def update_config(case_id: str, config: CaseConfig):
    case_dir = case_dir_or_404(case_id)
    meta = read_meta(case_dir)

    for d in ["0", "constant", "system", "constant/triSurface", "postProcessing"]:
        (case_dir / d).mkdir(parents=True, exist_ok=True)

    try:
        # lock del caso tenuto per tutta la generazione dei dict: prima il
        # controllo era separato dalle scritture (TOCTOU col worker).
        with case_write_lock(case_id):
            generate_case_files(case_dir, config, meta)
    except FoamGenerationError as exc:
        raise ApiError(422, "config.invalid", str(exc))

    try:
        meta = json.loads((case_dir / "case.json").read_text())
    except Exception:
        meta = read_meta(case_dir)
    invalidate_case_meta_cache(case_dir)
    index_case_metadata(case_id, meta)

    return {
        "status": "config_generated",
        "case_id": case_id,
    }

class DomainSuggestionRequest(BaseModel):
    """Margini del dominio in lunghezze di riferimento della geometria.
    I limiti superiori non sono arbitrari: oltre ~10 lunghezze a valle una
    mesh diventa ingestibile senza cambiare il risultato."""

    stl_file: str = ""
    upstream: float = Field(default=1.0, ge=0, le=20)
    downstream: float = Field(default=3.0, ge=0, le=50)
    lateral: float = Field(default=1.0, ge=0, le=20)
    vertical: float = Field(default=1.0, ge=0, le=20)
    cell_size: float | None = Field(default=None, gt=0)


def _resolve_geometry(case_dir: Path, stl_file: str) -> Path:
    """Percorso dell'STL richiesto, o del primo STL del caso se il nome e'
    vuoto. Un nome vuoto non e' un errore: la UI puo' chiedere "analizza la
    geometria" senza sapere quale sia la piu' recente."""
    tri_surface = case_dir / "constant/triSurface"
    name = Path(stl_file).name if stl_file else ""

    if name:
        path = safe_join(tri_surface, name)
        if not path.is_file():
            raise ApiError(
                404,
                "geometry.not_found",
                f"STL {name!r} non trovato in constant/triSurface: caricalo di nuovo.",
            )
        return path

    candidates = sorted(
        p for p in tri_surface.glob("*.stl")
        if p.is_file() and not p.name.endswith("_domain.stl")
    )
    if not candidates:
        raise ApiError(
            404,
            "geometry.not_found",
            "Nessuna geometria STL nel caso: carica un file prima di analizzarlo.",
        )
    return candidates[0]


@router.get("/{case_id}/geometry")
def geometry(case_id: str, stl_file: str = Query("", description="Nome STL in constant/triSurface")):
    """Metriche geometriche dello STL: bbox, area, volume, area frontale,
    lunghezza caratteristica, chiusura della superficie.

    Serve al pannello Geometria e alla stima di Reynolds: la lunghezza
    caratteristica e' quella che l'utente deve inserire in Fisica, e finora
    doveva misurarla a mano nel CAD.
    """
    case_dir = case_dir_or_404(case_id)
    path = _resolve_geometry(case_dir, stl_file)

    try:
        result = analyse_stl(path)
    except ValueError as exc:
        raise ApiError(400, "geometry.invalid", str(exc)) from exc

    return {"case_id": case_id, **result}


@router.post("/{case_id}/geometry/repair")
def geometry_repair(case_id: str, stl_file: str = Query("", description="Nome STL in constant/triSurface")):
    """Scrive `<nome>_repaired.stl` accanto all'originale (che non viene
    toccato) con vertici saldati, triangoli degeneri/duplicati rimossi e
    normali coerenti. I buchi non vengono tappati: restano nel report."""
    case_dir = case_dir_or_404(case_id)

    # Stesso lock delle altre scritture del caso: una riparazione lanciata
    # via API diretta mentre gira un job non deve toccare triSurface.
    with case_write_lock(case_id):
        path = _resolve_geometry(case_dir, stl_file)
        try:
            triangles = read_stl(path)
            before = analyse(triangles, stl_file=path.name)
            repaired, summary = repair_geometry(triangles)
        except ValueError as exc:
            raise ApiError(400, "geometry.invalid", str(exc)) from exc

        target = path.with_name(f"{path.stem}_repaired.stl")
        write_ascii_stl(target, repaired, name=target.stem)

    return {
        "case_id": case_id,
        "source_file": path.name,
        "repaired_file": target.name,
        "summary": summary,
        "before": before,
        "after": analyse_stl(target),
    }


@router.post("/{case_id}/domain-suggestion")
def domain_suggestion(case_id: str, payload: DomainSuggestionRequest):
    """Dominio box calcolato dal bounding box della geometria.

    Il calcolo e' nel backend, non nel browser, perche' il bounding box
    esatto sta nell'STL sul server: il frontend conosce solo i byte che ha
    caricato, e dopo un reload non li ha piu'. Il risultato e' una proposta:
    l'utente puo' modificarla a mano prima di salvare.
    """
    case_dir = case_dir_or_404(case_id)

    path = _resolve_geometry(case_dir, payload.stl_file)

    try:
        suggestion = suggest_domain_from_file(
            path,
            upstream=payload.upstream,
            downstream=payload.downstream,
            lateral=payload.lateral,
            vertical=payload.vertical,
            cell_size=payload.cell_size,
        )
    except ValueError as exc:
        raise ApiError(400, "geometry.invalid", str(exc)) from exc

    return {"case_id": case_id, **suggestion}
