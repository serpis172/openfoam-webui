import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import time
from pathlib import Path

import redis
from case_lock import CaseBusyError, CaseLock
from celery import Celery
from fsutil import case_json_lock, write_text_atomic

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
CASE_ROOT = Path(os.getenv("CASE_ROOT", "/data/cases"))
OPENFOAM_BASHRC = os.getenv("OPENFOAM_BASHRC", "/opt/openfoam2406/etc/bashrc")
JOB_TIMEOUT_SECONDS = int(os.getenv("JOB_TIMEOUT_SECONDS", "86400"))
RESULT_EXPIRES_SECONDS = int(os.getenv("RESULT_EXPIRES_SECONDS", str(7 * 86400)))

# ponytail: prima ogni step aveva come limite l'intero JOB_TIMEOUT_SECONDS
# (24 h): un blockMesh o un foamToVTK appeso teneva macchina, worker e lock
# del caso occupati per un giorno prima di fallire. Questi sono i limiti
# propri degli step brevi; il solver non compare qui e ricade sul budget
# totale del job, che e' l'unico step che puo' durare ore.
STEP_TIMEOUT_SECONDS = {
    "blockMesh": 900,
    "snappyHexMesh": 3600,
    "checkMesh": 600,
    "decomposePar": 900,
    "reconstructPar": 3600,
    "foamToVTK": 3600,
}

# Scadenza assoluta per job: fissata dal primo step, condivisa da tutti gli
# altri, cosi' una run non puo' durare piu' del budget anche sommando step.
JOB_DEADLINES: dict[str, float] = {}

# ponytail: config.json puo' essere sovrascritto a mano tramite l'editor di
# testo (PUT /files/{case_id}/text/config.json), che bypassa la validazione
# pydantic di models.py. Questo e' l'unico punto dove "solver" diventa
# argv[0] di un subprocess reale: e' qui che va bloccato, non solo a monte.
ALLOWED_SOLVERS = {
    "simpleFoam", "pimpleFoam", "interFoam", "pisoFoam", "icoFoam",
    "rhoSimpleFoam", "rhoPimpleFoam", "buoyantSimpleFoam", "buoyantPimpleFoam",
}
MAX_PROCESSORS = 64

celery = Celery("tasks", broker=REDIS_URL, backend=REDIS_URL)
# Stessa configurazione di backend/app/celery_app.py: prima il worker
# usava i default Celery (ack anticipato, nessun time limit, result_expires
# 24 h). task_acks_late=True e i limiti vanno allineati esplicitamente
# perche' i due processi sono immagini diverse.
celery.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="Europe/Rome",
    enable_utc=True,
    task_track_started=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    task_time_limit=JOB_TIMEOUT_SECONDS + 600,
    task_soft_time_limit=JOB_TIMEOUT_SECONDS,
    result_expires=RESULT_EXPIRES_SECONDS,
)

ACTIVE_PROCESSES = {}
# lock Redis per job (vedi case_lock.py): run_step lo rinnova mentre il
# solver gira, cosi' un worker morto libera il caso entro pochi minuti.
ACTIVE_LOCKS: dict[str, CaseLock] = {}

EVENT_CHANNEL = "case:{case_id}:events"
EVENT_LOG_BATCH_SECONDS = 0.5
_RESIDUAL_RE = re.compile(
    r"Solving for (?P<field>[A-Za-z0-9_]+), "
    r"Initial residual = (?P<initial>[0-9.eE+-]+), "
    r"Final residual = (?P<final>[0-9.eE+-]+), "
    r"No Iterations (?P<iterations>[0-9]+)"
)


def redis_client():
    return redis.Redis.from_url(REDIS_URL)


def publish_event(r, case_id: str, payload: dict) -> None:
    """Pubblica un evento sul canale Pub/Sub del caso (ROADMAP 2.2).

    Il backend FastAPI e' iscritto a questo canale e inoltra ogni evento
    al client via WebSocket: niente polling dei file di log. Un errore
    qui (Redis giu' per un attimo) non deve mai far fallire il solver."""
    try:
        r.publish(EVENT_CHANNEL.format(case_id=case_id), json.dumps(payload))
    except Exception:
        pass


def record_run_outcome(
    case_dir: Path, job_id: str | None, status: str, error: str | None = None
) -> None:
    """Persiste lo stato terminale della run in case.json.

    Il result backend Celery scade (result_expires): senza questa copia una
    run conclusa tornava "queued" dopo la scadenza e non si poteva piu'
    eliminare. Si aggiorna solo la voce gia' registrata dall'API; un errore
    di scrittura non deve mai far fallire il job.
    """
    if not job_id or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", job_id):
        return
    try:
        meta_file = case_dir / "case.json"
        if not meta_file.exists():
            return
        with case_json_lock(case_dir):
            meta = json.loads(meta_file.read_text())
            if not isinstance(meta, dict):
                return
            runs = meta.get("runs")
            if not isinstance(runs, list):
                return
            now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            found = False
            for entry in runs:
                if isinstance(entry, dict) and entry.get("job_id") == job_id:
                    entry["status"] = status
                    entry["finished_at"] = now
                    entry["error"] = error if status != "completed" else None
                    found = True
                    break
            if not found:
                return
            meta["updated_at"] = now
            write_text_atomic(meta_file, json.dumps(meta, indent=2))
    except Exception:
        pass


def _job_was_cancelled(job_id: str | None) -> bool:
    if not job_id:
        return False
    try:
        return bool(redis_client().get(f"cancelled:{job_id}"))
    except Exception:
        return False


def _run_with_outcome(self, case_id: str, fn):
    """Esegue il task e persiste esito/errore/finished_at nello storico."""
    job_id = self.request.id
    try:
        result = fn()
    except BaseException as exc:
        status = "cancelled" if _job_was_cancelled(job_id) else "failed"
        record_run_outcome(CASE_ROOT / case_id, job_id, status, str(exc))
        raise
    record_run_outcome(CASE_ROOT / case_id, job_id, "completed")
    return result


def extract_residuals(text: str) -> dict[str, list[float]]:
    """Residui *iniziali* per campo, nell'ordine in cui compaiono nel log.

    Si traccia l'Initial residual (non il Final) perche' e' quello che
    OpenFOAM e la letteratura CFD usano per giudicare la convergenza: il
    Final dipende dalla tolleranza del solver lineare e resta quasi
    sempre sotto soglia anche quando la soluzione non converge."""
    out: dict[str, list[float]] = {}
    for m in _RESIDUAL_RE.finditer(text):
        out.setdefault(m.group("field"), []).append(float(m.group("initial")))
    return out


def find_openfoam_bashrc() -> Path:
    """Restituisce lo script d'ambiente OpenFOAM, o solleva un errore chiaro.

    Prima foam_command faceva `source ... || true` a occhi chiusi: se il
    percorso in OPENFOAM_BASHRC non esisteva (i pacchetti .deb ESI
    installano di norma in /usr/lib/openfoam/openfoamXXXX, non in /opt) il
    `source` falliva in silenzio e il primo comando (blockMesh) usciva con
    "command not found" (codice 127) - il tipico "meshing fail" senza
    spiegazione. Ora si prova prima il percorso configurato, poi le
    posizioni standard, e se non c'e' nulla l'errore dice cosa cercare."""
    candidates = [Path(OPENFOAM_BASHRC)]
    for pattern in ("usr/lib/openfoam/openfoam*/etc/bashrc", "opt/openfoam*/etc/bashrc"):
        candidates.extend(sorted(Path("/").glob(pattern), reverse=True))

    for candidate in candidates:
        if candidate.is_file():
            return candidate

    raise RuntimeError(
        f"Ambiente OpenFOAM non trovato: {OPENFOAM_BASHRC} non esiste e nessuna "
        "installazione in /usr/lib/openfoam o /opt. Controlla OPENFOAM_BASHRC "
        "nel .env e che l'immagine del worker sia stata costruita "
        "correttamente (docker compose build worker)."
    )


def foam_command(args):
    return [
        "/bin/bash",
        "-lc",
        'source "$1" >/dev/null 2>&1 || true; shift; exec "$@"',
        "openfoam-runner",
        str(find_openfoam_bashrc()),
        *args,
    ]


def kill_process_group(proc, grace_seconds: float = 5.0):
    """SIGTERM al process group, poi SIGKILL solo se serve davvero.

    Prima: sleep(3) fisso + SIGKILL sempre, anche se il solver aveva gia'
    chiuso pulito (decomposePar/mpirun a volte impiegano piu' di 3 s a
    scrivere l'ultimo timestep: venivano uccisi a meta' scrittura)."""
    try:
        pgid = os.getpgid(proc.pid)
    except ProcessLookupError:
        return
    try:
        os.killpg(pgid, signal.SIGTERM)
        try:
            proc.wait(timeout=grace_seconds)
            return
        except subprocess.TimeoutExpired:
            pass
        os.killpg(pgid, signal.SIGKILL)
        proc.wait(timeout=5)
    except (ProcessLookupError, subprocess.TimeoutExpired):
        pass
    except Exception:
        pass


def job_deadline(job_id: str) -> float:
    """Scadenza assoluta del job: il primo step la fissa, gli altri la ereditano."""
    return JOB_DEADLINES.setdefault(job_id, time.time() + JOB_TIMEOUT_SECONDS)


def step_timeout(step_name: str) -> int:
    """Limite proprio dello step; il solver ricade sul budget del job."""
    return STEP_TIMEOUT_SECONDS.get(step_name, JOB_TIMEOUT_SECONDS)


def _step_deadline(job_id: str, step_name: str, timeout_seconds: int | None = None) -> tuple[float, int]:
    """Scadenza dello step: il minore fra il suo limite e il budget residuo."""
    remaining = job_deadline(job_id) - time.time()

    if remaining <= 0:
        raise RuntimeError(
            f"Budget di esecuzione del job esaurito ({JOB_TIMEOUT_SECONDS} s) "
            f"prima di avviare {step_name}"
        )

    limit = int(min(timeout_seconds or step_timeout(step_name), remaining))
    return time.time() + limit, limit


def run_step(task, job_id, case_dir, step_name, args, timeout_seconds=None):
    # Il calcolo va fatto PRIMA di toccare il caso: col budget esaurito non
    # deve partire nessun altro processo.
    deadline, limit = _step_deadline(job_id, step_name, timeout_seconds)
    case_id = case_dir.name
    task.update_state(
        state="RUNNING",
        meta={
            "case_id": case_id,
            "step": step_name,
            "command": " ".join(args),
        },
    )

    log_path = case_dir / f"log.{step_name}"
    r = redis_client()
    lock = ACTIVE_LOCKS.get(job_id)

    publish_event(r, case_id, {"type": "step", "step": step_name, "state": "started"})

    with log_path.open("w", encoding="utf-8") as log:
        log.write("$ " + " ".join(shlex.quote(str(a)) for a in args) + "\n\n")
        log.flush()

        try:
            proc = subprocess.Popen(
                foam_command(args),
                cwd=str(case_dir),
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        except FileNotFoundError as exc:
            log.write(f"\n[errore] comando non trovato: {exc}\n")
            log.flush()
            raise RuntimeError(
                f"{step_name}: comando non disponibile nell'immagine del worker "
                f"({args[0] if args else step_name}). Per cfMesh serve il binario "
                f"cartesianMesh nell'immagine (vedi worker/Dockerfile)."
            ) from exc

        ACTIVE_PROCESSES[job_id] = proc
        tailer = _LogTailer(log_path)
        last_flush = 0.0

        try:
            while True:
                if r.get(f"cancel:{job_id}"):
                    kill_process_group(proc)
                    tailer.flush(r, case_id, step_name)
                    # Il task chiude comunque in FAILURE (l'eccezione e' il
                    # modo per fermarlo): questo marcatore e' cio' che il
                    # backend legge per mostrare "cancelled" invece di
                    # "failed" (vedi jobs.py::cancelled_jobs).
                    r.setex(f"cancelled:{job_id}", 86400, "1")
                    raise RuntimeError(f"Job annullato durante {step_name}")

                if time.time() > deadline:
                    kill_process_group(proc)
                    tailer.flush(r, case_id, step_name)
                    raise RuntimeError(f"Timeout durante {step_name} (limite {limit} s)")

                if lock is not None:
                    lock.extend()

                try:
                    rc = proc.wait(timeout=0.25)
                    break
                except subprocess.TimeoutExpired:
                    pass

                if time.monotonic() - last_flush >= EVENT_LOG_BATCH_SECONDS:
                    tailer.flush(r, case_id, step_name)
                    last_flush = time.monotonic()
        finally:
            # prima veniva rimosso solo sul percorso di successo: su
            # annullamento/timeout il processo restava per sempre nel dict
            ACTIVE_PROCESSES.pop(job_id, None)

    tailer.flush(r, case_id, step_name)
    publish_event(
        r, case_id,
        {"type": "step", "step": step_name, "state": "done" if rc == 0 else "failed", "returncode": rc},
    )

    if rc != 0:
        tail = "\n".join(log_path.read_text(errors="ignore").splitlines()[-80:])
        raise RuntimeError(f"Step {step_name} fallito con codice {rc}\n{tail}")


def refresh_case_lock(job_id: str, min_interval: float = 0.0) -> None:
    """Rinnova il lock Redis del job anche fuori da ``run_step``.

    Il TTL e' 120 s e ``run_step`` lo rinnova nel loop che aspetta il
    subprocess. Le fasi che non lanciano nulla pero' possono durare di piu':
    rendering delle miniature, parsing dei log, export del GLB. Senza questi
    rinnovi il lock scade mentre il job lavora, e un secondo worker (o un
    ``--concurrency`` piu' alto) farebbe partire un altro job sullo stesso
    caso, con ``clean_case`` che cancella i file sotto i piedi.
    """
    lock = ACTIVE_LOCKS.get(job_id)
    if lock is not None:
        lock.extend(min_interval=min_interval)


class _LogTailer:
    """Legge solo le righe *nuove* di un log e le pubblica su Redis.

    Tiene l'offset del file e un buffer per l'ultima riga parziale: il
    solver scrive a blocchi, quindi una riga puo' arrivare spezzata fra
    due letture e un residuo parsato a meta' sarebbe un numero sbagliato."""

    MAX_LINES_PER_EVENT = 200

    def __init__(self, path: Path):
        self.path = path
        self.offset = 0
        self.partial = ""

    def read_new_lines(self) -> list[str]:
        try:
            with self.path.open("r", encoding="utf-8", errors="ignore") as fh:
                fh.seek(self.offset)
                chunk = fh.read()
                self.offset = fh.tell()
        except FileNotFoundError:
            return []
        if not chunk:
            return []
        text = self.partial + chunk
        lines = text.split("\n")
        self.partial = lines.pop()  # ultima riga, forse incompleta
        return lines

    def flush(self, r, case_id: str, step_name: str) -> None:
        lines = self.read_new_lines()
        if not lines:
            return
        residuals = extract_residuals("\n".join(lines))
        if residuals:
            publish_event(r, case_id, {"type": "residuals", "step": step_name, "values": residuals})
        for i in range(0, len(lines), self.MAX_LINES_PER_EVENT):
            publish_event(
                r, case_id,
                {"type": "log", "step": step_name, "lines": lines[i : i + self.MAX_LINES_PER_EVENT]},
            )


STALE_POST_FILES = ("residuals.json", "report.json", "mesh_report.json", "mesh_preview.glb")

_TIME_DIR = re.compile(r"^[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?$")


def clean_case(case_dir: Path):
    """Rimuove i risultati di una run precedente, NON le condizioni iniziali.

    Bug corretto: il pattern "[0-9]*" cancellava anche la cartella `0/`,
    cioe' i campi iniziali (U, p, k, ...) che l'API scrive quando si salva
    la configurazione. Con `clean_start` di default True, ogni run
    partiva senza condizioni iniziali e il solver moriva con
    "cannot find file 0/U". Le cartelle dei tempi da rimuovere sono
    quelle numeriche con valore diverso da 0."""
    patterns = [
        "processor*",
        "log.*",
        "constant/polyMesh",
        "VTK",
    ]

    for pattern in patterns:
        for p in case_dir.glob(pattern):
            if p.is_file():
                p.unlink()
            elif p.is_dir():
                shutil.rmtree(p)

    for p in case_dir.iterdir():
        if p.is_dir() and _TIME_DIR.match(p.name) and float(p.name) != 0.0:
            shutil.rmtree(p)

    # Risultati di una run precedente: senza questa pulizia, durante una
    # nuova run la UI mostrava i residui, il report e le miniature della
    # run vecchia finche' il solver non ne scriveva di nuovi.
    post = case_dir / "postProcessing"
    for name in STALE_POST_FILES:
        (post / name).unlink(missing_ok=True)
    for thumb in post.glob("thumb_*.png") if post.is_dir() else []:
        thumb.unlink(missing_ok=True)


def read_log_tail(path: Path, max_bytes: int = 4 * 1024 * 1024) -> str:
    """Ultimi ``max_bytes`` byte di un log, come testo.

    Perche': parse_residuals leggeva ogni log del caso per INTERO a fine
    run. Con un solver che gira per ore e log da centinaia di MB questo
    costava secondi e RAM inutile: i residui utili stanno in coda. La prima
    riga tagliata a meta' viene scartata per non parsare un numero parziale.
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


def archive_run_results(case_dir: Path, job_id: str, residuals: dict) -> None:
    """Archivia residui e forze della run per il confronto (Fase 4.2).

    ``residuals.json`` e ``forces.dat`` vengono sovrascritti a ogni run:
    senza una copia per job_id il confronto tra due run non potrebbe
    leggere la storia della prima. Un errore qui non deve far fallire la
    run: l'archivio e' un extra per la pagina Risultati.
    """
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", job_id or ""):
        return
    try:
        post = case_dir / "postProcessing"
        runs_dir = post / "runs"
        runs_dir.mkdir(parents=True, exist_ok=True)
        force_files = sorted((post / "forces").glob("*/forces.dat"))
        forces_text = force_files[-1].read_text(errors="ignore") if force_files else ""
        payload = {
            "job_id": job_id,
            "residuals": residuals,
            "forces_text": forces_text,
        }
        write_text_atomic(runs_dir / f"{job_id}.json", json.dumps(payload))
    except Exception:
        pass


def parse_residuals(case_dir: Path):
    """Residui iniziali per campo, uniti da tutti i log del caso."""
    residuals: dict[str, list[float]] = {}

    for log in sorted(case_dir.glob("log.*")):
        for field, values in extract_residuals(read_log_tail(log)).items():
            residuals.setdefault(field, []).extend(values)

    return residuals


def parse_check_mesh(case_dir: Path):
    log = case_dir / "log.checkMesh"

    if not log.exists():
        return {}

    text = log.read_text(errors="ignore")

    report = {}

    points = re.search(r"points:\s+(\d+)", text)
    if points:
        report["points"] = int(points.group(1))

    faces = re.search(r"faces:\s+(\d+)", text)
    if faces:
        report["faces"] = int(faces.group(1))

    cells = re.search(r"cells:\s+(\d+)", text)
    if cells:
        report["cells"] = int(cells.group(1))

    non_ortho = re.search(r"Mesh non-orthogonality Max:\s+([0-9.eE+-]+)", text)
    if non_ortho:
        report["max_non_orthogonality"] = float(non_ortho.group(1))

    # ponytail: l'output reale di checkMesh usa "=" ("Max skewness = 0.5
    # OK."), non ":". Con ":" questo non ha mai fatto match, la skewness
    # non veniva mai riportata. Provo entrambe le forme per non rompere
    # su versioni OpenFOAM che formattano diversamente.
    skewness = re.search(r"Max skewness\s*[:=]\s+([0-9.eE+-]+)", text)
    if skewness:
        report["max_skewness"] = float(skewness.group(1))

    aspect_ratio = re.search(r"Max aspect ratio\s*[:=]\s+([0-9.eE+-]+)", text)
    if aspect_ratio:
        report["max_aspect_ratio"] = float(aspect_ratio.group(1))

    # Celle invertite: checkMesh le segnala con "***Zero or negative cell
    # volume detected" (a volte seguito da un conteggio). Senza questo
    # parsing validate_mesh_quality non vedeva mai n_inverted_cells.
    negative_count = re.search(
        r"(?:negative|zero)[- ]volume cells?\s*[:=]\s*(\d+)", text, re.IGNORECASE
    )
    if negative_count:
        report["n_inverted_cells"] = int(negative_count.group(1))
    elif re.search(r"(?:zero or )?negative cell volume", text, re.IGNORECASE):
        report["n_inverted_cells"] = 1  # presenza certa, conteggio non stampato

    failed = re.search(r"Failed\s+(\d+)\s+mesh checks", text)
    if failed:
        report["failed_checks"] = int(failed.group(1))
    report["mesh_ok"] = bool(re.search(r"Mesh OK\.", text))

    return report


def check_mesh_inputs(case_dir: Path, mesh: dict, mesh_type: str) -> None:
    """Controlla PRIMA di lanciare OpenFOAM che i file necessari esistano.

    Ogni errore qui sotto, in passato, arrivava come un fallimento
    criptico di blockMesh/snappyHexMesh ("cannot find file ...", codice
    di uscita 1) dopo aver gia' pulito il caso. Qui il messaggio dice
    cosa manca e come rimediare."""
    if mesh_type not in ("blockMesh", "snappyHexMesh", "cfMesh"):
        raise RuntimeError(
            f"mesh_type non supportato: {mesh_type!r} (valori ammessi: "
            "blockMesh, snappyHexMesh, cfMesh)"
        )

    if mesh_type == "blockMesh":
        if not (case_dir / "system/blockMeshDict").is_file():
            raise RuntimeError(
                "system/blockMeshDict mancante: salva di nuovo la configurazione "
                "del caso per rigenerare i file OpenFOAM."
            )
        return

    stl_file = mesh.get("stl_file") or ""
    if not stl_file:
        raise RuntimeError(
            f"mesh_type {mesh_type} ma nessun file STL selezionato "
            "(mesh.stl_file vuoto): carica una geometria e selezionala."
        )

    stl_path = case_dir / "constant/triSurface" / Path(stl_file).name
    if not stl_path.is_file():
        raise RuntimeError(
            f"File STL {Path(stl_file).name!r} non trovato in "
            "constant/triSurface: caricalo di nuovo."
        )

    dict_name = "meshDict" if mesh_type == "cfMesh" else "snappyHexMeshDict"
    if not (case_dir / f"system/{dict_name}").is_file():
        raise RuntimeError(
            f"system/{dict_name} mancante: salva di nuovo la "
            "configurazione del caso per rigenerarlo."
        )

    if mesh_type == "cfMesh" and mesh.get("cfmesh_domain") == "external":
        # Il dominio box+oggetto lo costruisce il backend al salvataggio della
        # config (perche' li' c'e' gia' lo STL). Se manca, cartesianMesh
        # partirebbe con un surfaceFile inesistente e fallirebbe dopo aver
        # ripulito il caso.
        domain_stl = case_dir / "constant/triSurface" / f"{Path(stl_file).stem}_domain.stl"
        if not domain_stl.is_file():
            raise RuntimeError(
                f"Dominio cfMesh {domain_stl.name!r} mancante: salva di nuovo la "
                "configurazione del caso (il dominio esterno viene rigenerato "
                "dal STL della geometria)."
            )


def _generate_mesh(self, job_id: str, case_dir: Path, config: dict) -> dict:
    """Meshing + checkMesh + preview WebGL: fattorizzato fuori da
    run_openfoam_case perche' serve anche al job "solo mesh" (l'utente
    vuole vedere/validare la mesh prima di lanciare una simulazione
    intera, che puo' durare ore).

    ponytail (Bug #7, MESHING_FIXES.md): l'intera funzione gira dentro
    mesh_generation_lock - senza, due job di mesh concorrenti sullo
    stesso caso potevano correre: uno cancella case_dir/0/* mentre
    l'altro ci sta ancora scrivendo, con un FileNotFoundError a meta'
    esecuzione e la cartella del caso lasciata in uno stato inconsistente
    che richiedeva pulizia manuale. mesh_generation_lock (file_locking.py)
    era gia' scritto e testato ma mai collegato qui."""
    from file_locking import FileLockError, mesh_generation_lock

    try:
        with mesh_generation_lock(case_dir, case_id=case_dir.name):
            return _generate_mesh_locked(self, job_id, case_dir, config)
    except FileLockError as exc:
        # stesso pattern di errore delle altre eccezioni gestite da
        # run_step/celery: il messaggio arriva cosi' com'e' fino alla UI,
        # deve essere comprensibile a un utente, non solo a un log.
        raise RuntimeError(str(exc)) from exc


def _generate_mesh_locked(self, job_id: str, case_dir: Path, config: dict) -> dict:
    mesh = config.get("mesh", {})
    run_settings = config.get("run", {})

    mesh_type = mesh.get("mesh_type", "blockMesh")
    check_mesh_inputs(case_dir, mesh, mesh_type)

    if run_settings.get("clean_start", True):
        clean_case(case_dir)

    if mesh_type == "cfMesh":
        # cfMesh genera la mesh da zero: il background blockMesh non serve
        # (e anzi verrebbe sovrascritto). cartesianMesh legge
        # system/meshDict e constant/triSurface.
        run_step(self, job_id, case_dir, "cartesianMesh", ["cartesianMesh"])

        if mesh.get("cfmesh_domain") == "external":
            # cfMesh marca ogni patch come `wall`, compreso il box del
            # dominio: senza questo passo le wall function e la distanza di
            # parete verrebbero applicate anche a inlet/outlet.
            run_step(self, job_id, case_dir, "changeDictionary", ["changeDictionary"])
    else:
        run_step(self, job_id, case_dir, "blockMesh", ["blockMesh"])

    if mesh_type == "snappyHexMesh":
        # ponytail: qui c'era anche un passo `surfaceFeatureExtract`. Il
        # generatore (templates_generator.py) non scrive mai
        # system/surfaceFeatureExtractDict e snappyHexMeshDict ha
        # `features ( )` vuoto: il passo non poteva che fallire con "cannot
        # find file", senza produrre nulla che snappyHexMesh usasse. Se in
        # futuro si aggiunge il feature-snapping, va aggiunto insieme al
        # dict e ai riferimenti .eMesh, non prima.
        run_step(self, job_id, case_dir, "snappyHexMesh", ["snappyHexMesh", "-overwrite"])

    run_step(self, job_id, case_dir, "checkMesh", ["checkMesh"])

    mesh_report = parse_check_mesh(case_dir)
    mesh_report["mesh_type"] = mesh_type
    mesh_report["generated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    # ponytail (Bug #2, MESHING_FIXES.md): checkMesh puo' completare
    # "con successo" (exit 0) su una mesh comunque inutilizzabile - 0
    # celle perche' la geometria non interseca il dominio, celle
    # invertite, skewness estrema. Prima questi casi arrivavano al
    # solver, che falliva molto piu' tardi con un errore criptico.
    # validate_mesh_quality era gia' scritta e testata ma mai chiamata.
    from mesh_validation import validate_mesh_quality

    quality = validate_mesh_quality(mesh_report, case_dir.name)
    mesh_report["mesh_valid"] = quality["is_valid"]
    mesh_report["quality_issues"] = quality["issues"]
    mesh_report["quality_warnings"] = quality["warnings"]

    post_dir = case_dir / "postProcessing"
    post_dir.mkdir(exist_ok=True)
    write_text_atomic(post_dir / "mesh_report.json", json.dumps(mesh_report, indent=2))

    if not quality["is_valid"]:
        # mesh_report.json resta scritto (la UI deve poter mostrare
        # perche' e' fallita), ma non ha senso continuare con
        # foamToVTK/preview su una mesh che il solver rifiuterebbe
        # comunque - risparmia tempo e non produce un preview fuorviante
        # di una mesh a 0 celle.
        return mesh_report

    # foamToVTK sulla sola mesh (nessun campo risolto ancora, ma la
    # geometria si', e' quello che ci serve sia per il viewer trame
    # esistente sia per il preview WebGL qui sotto)
    refresh_case_lock(job_id)
    run_step(self, job_id, case_dir, "foamToVTK", ["foamToVTK", "-latestTime"])

    try:
        from mesh_export import DegenerateMeshError, export_mesh_preview
        from thumbnails import find_internal_meshes

        vtk_files = find_internal_meshes(case_dir)
        if vtk_files:
            try:
                # il decimate/export su mesh grandi puo' durare piu' del TTL
                # del lock: rinnovarlo prima e dopo la fase piu' lenta
                refresh_case_lock(job_id)
                preview_stats = export_mesh_preview(
                    vtk_files[-1], post_dir / "mesh_preview.glb"
                )
                refresh_case_lock(job_id)
                mesh_report["preview"] = preview_stats
            except DegenerateMeshError as exc:
                # ROADMAP 1.3: mesh vuota/invertita -> report chiaro in UI,
                # mai un 500 del worker per un'eccezione PyVista opaca.
                mesh_report["mesh_valid"] = False
                mesh_report["quality_issues"] = list(mesh_report.get("quality_issues", [])) + exc.issues
        write_text_atomic(post_dir / "mesh_report.json", json.dumps(mesh_report, indent=2))
    except Exception as exc:
        # il preview WebGL e' un extra visivo, non deve far fallire il job
        # di meshing: la mesh e' comunque generata e checkMesh ha girato.
        mesh_report["preview_error"] = str(exc)
        write_text_atomic(post_dir / "mesh_report.json", json.dumps(mesh_report, indent=2))

    publish_event(redis_client(), case_dir.name, {"type": "mesh", "mesh_valid": mesh_report.get("mesh_valid", False)})
    return mesh_report


def _run_locked(task, case_id: str, fn):
    """Esegue ``fn`` tenendo il lock Redis del caso (ROADMAP 1.4).

    Un job che trova il caso occupato fallisce subito con un messaggio
    leggibile, prima di toccare qualunque file: niente piu' clean_case che
    cancella la mesh sotto i piedi di una run gia' avviata."""
    lock = CaseLock(redis_client(), case_id)
    try:
        lock.acquire()
    except CaseBusyError as exc:
        raise RuntimeError(str(exc)) from exc

    job_id = task.request.id
    ACTIVE_LOCKS[job_id] = lock
    try:
        return fn()
    finally:
        ACTIVE_LOCKS.pop(job_id, None)
        JOB_DEADLINES.pop(job_id, None)
        lock.release()


def _validate_case_id(case_id: str) -> None:
    # stesso pattern di backend/app/security.py::validate_case_id: il
    # task e' accodabile anche da fuori l'API, il case_id diventa un path
    if not re.fullmatch(r"[a-zA-Z0-9_-]{6,64}", case_id or ""):
        raise ValueError(f"case_id non valido: {case_id!r}")


@celery.task(bind=True, name="tasks.generate_mesh_only")
def generate_mesh_only(self, case_id):
    _validate_case_id(case_id)
    return _run_with_outcome(
        self, case_id, lambda: _run_locked(self, case_id, lambda: _generate_mesh_only(self, case_id))
    )


def _generate_mesh_only(self, case_id):
    """Job leggero: solo mesh + checkMesh + preview, niente solver.
    Serve al passo "Mesh" del wizard/workspace: l'utente vuole vedere
    e validare la mesh prima di impegnarsi in una run che puo' durare
    ore."""
    job_id = self.request.id
    case_dir = CASE_ROOT / case_id

    if not case_dir.exists():
        raise FileNotFoundError(f"Caso non trovato: {case_id}")

    config = json.loads((case_dir / "config.json").read_text())
    mesh = config.get("mesh", {})

    processors = int(mesh.get("processors", 1))
    if not (1 <= processors <= MAX_PROCESSORS):
        raise ValueError(f"processors fuori range (1-{MAX_PROCESSORS}): {processors}")

    mesh_report = _generate_mesh(self, job_id, case_dir, config)

    return {"status": "mesh_completed", "case_id": case_id, "mesh_report": mesh_report}


@celery.task(bind=True, name="tasks.run_openfoam_case")
def run_openfoam_case(self, case_id):
    _validate_case_id(case_id)
    return _run_with_outcome(
        self, case_id, lambda: _run_locked(self, case_id, lambda: _run_openfoam_case(self, case_id))
    )


def _run_openfoam_case(self, case_id):
    job_id = self.request.id
    case_dir = CASE_ROOT / case_id

    if not case_dir.exists():
        raise FileNotFoundError(f"Caso non trovato: {case_id}")

    config = json.loads((case_dir / "config.json").read_text())

    mesh = config.get("mesh", {})
    run_settings = config.get("run", {})
    physics = config.get("physics", {})

    solver = physics.get("solver", "simpleFoam")
    if solver not in ALLOWED_SOLVERS:
        raise ValueError(f"Solver non consentito: {solver!r}")

    processors = int(mesh.get("processors", 1))
    if not (1 <= processors <= MAX_PROCESSORS):
        raise ValueError(f"processors fuori range (1-{MAX_PROCESSORS}): {processors}")

    mesh_report = _generate_mesh(self, job_id, case_dir, config)

    # ponytail: _generate_mesh restituisce (senza sollevare) quando la mesh
    # e' inutilizzabile, cosi' il job "solo mesh" puo' mostrare il motivo.
    # Ma una run completa non deve proseguire: prima lanciava comunque
    # decomposePar/solver su una mesh a 0 celle, con un errore molto piu'
    # criptico e minuti/ore dopo.
    if not mesh_report.get("mesh_valid", False):
        issues = "; ".join(mesh_report.get("quality_issues") or ["mesh non valida"])
        raise RuntimeError(f"Mesh non valida, simulazione non avviata: {issues}")

    if solver == "interFoam" and (case_dir / "system/setFieldsDict").is_file():
        run_step(self, job_id, case_dir, "setFields", ["setFields"])

    if processors > 1:
        run_step(self, job_id, case_dir, "decomposePar", ["decomposePar", "-force"])
        run_step(
            self,
            job_id,
            case_dir,
            solver,
            ["mpirun", "-np", str(processors), solver, "-parallel"],
        )
        run_step(self, job_id, case_dir, "reconstructPar", ["reconstructPar", "-latestTime"])
    else:
        run_step(self, job_id, case_dir, solver, [solver])

    vtk_args = ["foamToVTK"]
    if run_settings.get("vtk_all_times", False):
        vtk_args.append("-allTime")
    else:
        vtk_args.append("-latestTime")

    run_step(self, job_id, case_dir, "foamToVTK", vtk_args)

    post_dir = case_dir / "postProcessing"
    post_dir.mkdir(exist_ok=True)

    refresh_case_lock(job_id)
    residuals = parse_residuals(case_dir)
    write_text_atomic(post_dir / "residuals.json", json.dumps(residuals, indent=2))
    archive_run_results(case_dir, job_id, residuals)

    # Prima qui si riassegnava `mesh_report`, perdendo mesh_valid,
    # quality_issues e preview scritti da _generate_mesh: il report finale
    # contiene ora il checkMesh del log piu' i metadati della run.
    final_report = parse_check_mesh(case_dir)
    final_report["solver"] = solver
    final_report["processors"] = processors
    final_report["completed_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    final_report["mesh_valid"] = mesh_report.get("mesh_valid", True)
    final_report["final_residuals"] = {
        field: values[-1] for field, values in residuals.items() if values
    }

    write_text_atomic(post_dir / "report.json", json.dumps(final_report, indent=2))

    try:
        from thumbnails import render_thumbnails

        # renderizzare le miniature richiede secondi/minuti: senza rinnovo
        # il lock scadrebbe a job ancora in corso
        refresh_case_lock(job_id)
        final_report["thumbnails"] = render_thumbnails(case_dir)
        refresh_case_lock(job_id)
        write_text_atomic(post_dir / "report.json", json.dumps(final_report, indent=2))
    except Exception as exc:  # le miniature sono un extra, mai far fallire la run
        final_report["thumbnails_error"] = str(exc)
        write_text_atomic(post_dir / "report.json", json.dumps(final_report, indent=2))

    publish_event(redis_client(), case_id, {"type": "done", "status": "completed"})

    return {
        "status": "completed",
        "case_id": case_id,
        "solver": solver,
        "processors": processors,
    }


# ponytail: DUPLICAZIONE VOLUTA con backend/app/routers/terminal.py::ALLOWED_COMMANDS,
# stesso motivo di ALLOWED_SOLVERS sopra - il worker e' l'ultima linea di
# difesa prima che il nome del comando diventi argv reale. Qui il valore e'
# l'argv list intera (non solo il nome del binario): un utente non deve
# poter passare flag arbitrari a un comando altrimenti innocuo. Se aggiungi
# un comando qui, aggiungilo anche nel router con la stessa chiave.
ALLOWED_TERMINAL_COMMANDS = {
    "ls": ["ls", "-lah"],
    "pwd": ["pwd"],
    "foamInfo": ["foamInfo"],
    "checkMesh": ["checkMesh"],
    "foamToVTK": ["foamToVTK", "-latestTime"],
}

# comandi di ispezione rapida: se durano piu' di 2 minuti qualcosa non va
# (a differenza di una run solver, che puo' legittimamente durare ore).
TERMINAL_COMMAND_TIMEOUT_SECONDS = 120


@celery.task(bind=True, name="tasks.run_terminal_command")
def run_terminal_command(self, case_id, command_name):
    """Esegue un comando allowlisted nella directory del caso, riusando
    la stessa infrastruttura di run_step (log su file, cancellazione via
    redis, timeout, kill del process group) usata per mesh/solver.
    L'endpoint terminal.py era finora uno stub che non eseguiva nulla.

    Il caso viene BLOCCATO con lo stesso lock Redis dei job, non solo
    controllato: prima c'era un ``is_locked()`` seguito dall'avvio del
    processo, e fra i due un job di mesh poteva acquistare il lock
    (TOCTOU): i due avrebbero lavorato sulla stessa cartella, con
    ``clean_case`` che cancella i file sotto il comando in corso.
    ``SET NX`` e' atomico e il lock resta tenuto per tutta l'esecuzione."""
    _validate_case_id(case_id)
    case_dir = CASE_ROOT / case_id

    if not case_dir.exists():
        raise FileNotFoundError(f"Caso non trovato: {case_id}")

    if command_name not in ALLOWED_TERMINAL_COMMANDS:
        raise ValueError(f"Comando non consentito: {command_name!r}")

    return _run_with_outcome(
        self,
        case_id,
        lambda: _run_locked(
            self, case_id, lambda: _run_terminal_command(self, case_id, command_name)
        ),
    )


def _run_terminal_command(self, case_id, command_name):
    job_id = self.request.id
    case_dir = CASE_ROOT / case_id
    args = ALLOWED_TERMINAL_COMMANDS[command_name]
    step_name = f"terminal-{command_name}"

    run_step(
        self,
        job_id,
        case_dir,
        step_name,
        args,
        timeout_seconds=TERMINAL_COMMAND_TIMEOUT_SECONDS,
    )

    log_path = case_dir / f"log.{step_name}"
    output = log_path.read_text(errors="ignore") if log_path.exists() else ""

    return {
        "status": "completed",
        "case_id": case_id,
        "command": command_name,
        "output": output,
    }