import json
import os
import re
import shlex
from contextlib import contextmanager
import shutil
import signal
import subprocess
import time
from pathlib import Path

import redis
from celery import Celery

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")
# Stessa derivazione del backend (app/config.py) e del viewer: un solo
# DATA_ROOT, i casi stanno sempre in <DATA_ROOT>/cases. Prima il worker
# leggeva CASE_ROOT separatamente: due variabili da tenere allineate, e
# una sola sbagliata faceva lavorare il worker su una cartella diversa da
# quella che l'API mostrava.
DATA_ROOT = Path(os.getenv("DATA_ROOT", "/data"))
CASE_ROOT = DATA_ROOT / "cases"
OPENFOAM_BASHRC = os.getenv("OPENFOAM_BASHRC", "/opt/openfoam2406/etc/bashrc")
JOB_TIMEOUT_SECONDS = int(os.getenv("JOB_TIMEOUT_SECONDS", "86400"))

# ponytail: config.json puo' essere sovrascritto a mano tramite l'editor di
# testo (PUT /files/{case_id}/text/config.json), che bypassa la validazione
# pydantic di models.py. Questo e' l'unico punto dove "solver" diventa
# argv[0] di un subprocess reale: e' qui che va bloccato, non solo a monte.
# Stessa whitelist di backend/app/models.py (interFoam escluso: solver
# multifase non supportato dal generatore). Se aggiungi un solver qui,
# aggiornalo anche nel backend e nel frontend.
ALLOWED_SOLVERS = {
    "simpleFoam", "pimpleFoam", "pisoFoam", "icoFoam",
    "rhoSimpleFoam", "rhoPimpleFoam", "buoyantSimpleFoam", "buoyantPimpleFoam",
}
MAX_PROCESSORS = 64

celery = Celery("tasks", broker=REDIS_URL, backend=REDIS_URL)

ACTIVE_PROCESSES = {}


def redis_client():
    return redis.Redis.from_url(REDIS_URL)


CASE_LOCK_PREFIX = "ofweb:lock:case:"


@contextmanager
def case_lock(case_id: str):
    """Lock distribuito per caso, sopra al file lock `fcntl` esistente.

    Il file lock di file_locking.py protegge due processi sulla stessa
    macchina, ma non e' atomico rispetto a chi lo crea: due job partiti
    quasi insieme possono superarlo. Redis SET NX EX e' atomico e vale tra
    container diversi (piu' worker), quindi "simulazione gia' in corso"
    diventa un rifiuto immediato invece di due clean_case che si
    cancellano i file a vicenda.

    Se Redis non e' raggiungibile si prosegue: il file lock resta, e
    rifiutare ogni job perche' Redis manca sarebbe peggio del problema.
    """
    try:
        client = redis_client()
        lock = client.lock(
            CASE_LOCK_PREFIX + case_id,
            timeout=JOB_TIMEOUT_SECONDS + 600,
        )
        acquired = lock.acquire(blocking=False)
    except Exception:
        yield
        return

    if not acquired:
        raise RuntimeError(
            "Simulazione gia' in corso su questo caso: attendi che finisca "
            "o annullala prima di lanciarne un'altra."
        )

    try:
        yield
    finally:
        try:
            lock.release()
        except Exception:
            # Lock scaduto (job oltre il timeout) o Redis caduto: non e' un
            # errore da far fallire il job a posteriori.
            pass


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


def kill_process_group(proc):
    try:
        pgid = os.getpgid(proc.pid)
        os.killpg(pgid, signal.SIGTERM)
        time.sleep(3)
        os.killpg(pgid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    except Exception:
        pass


def run_step(task, job_id, case_dir, step_name, args, timeout_seconds=None):
    task.update_state(
        state="RUNNING",
        meta={
            "case_id": case_dir.name,
            "step": step_name,
            "command": " ".join(args),
        },
    )

    log_path = case_dir / f"log.{step_name}"
    deadline = time.time() + (timeout_seconds or JOB_TIMEOUT_SECONDS)
    r = redis_client()

    with log_path.open("w", encoding="utf-8") as log:
        log.write("$ " + " ".join(shlex.quote(str(a)) for a in args) + "\n\n")

        proc = subprocess.Popen(
            foam_command(args),
            cwd=str(case_dir),
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )

        ACTIVE_PROCESSES[job_id] = proc

        try:
            while True:
                if r.get(f"cancel:{job_id}"):
                    kill_process_group(proc)
                    raise RuntimeError(f"Job annullato durante {step_name}")

                if time.time() > deadline:
                    kill_process_group(proc)
                    raise RuntimeError(f"Timeout durante {step_name}")

                try:
                    rc = proc.wait(timeout=1)
                    break
                except subprocess.TimeoutExpired:
                    continue
        finally:
            # prima veniva rimosso solo sul percorso di successo: su
            # annullamento/timeout il processo restava per sempre nel dict
            ACTIVE_PROCESSES.pop(job_id, None)

    if rc != 0:
        tail = "\n".join(log_path.read_text(errors="ignore").splitlines()[-80:])
        raise RuntimeError(f"Step {step_name} fallito con codice {rc}\n{tail}")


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


def parse_residuals(case_dir: Path):
    pattern = re.compile(
        r"Solving for (?P<field>[A-Za-z0-9_]+), "
        r"Initial residual = (?P<initial>[0-9.eE+-]+), "
        r"Final residual = (?P<final>[0-9.eE+-]+), "
        r"No Iterations (?P<iterations>[0-9]+)"
    )

    residuals = {}

    for log in case_dir.glob("log.*"):
        text = log.read_text(errors="ignore")

        for match in pattern.finditer(text):
            field = match.group("field")
            residuals.setdefault(field, []).append(float(match.group("final")))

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
    (post_dir / "mesh_report.json").write_text(json.dumps(mesh_report, indent=2))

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
    # -ascii: il parser del viewer nativo (frontend/src/lib/vtp.ts) legge
    # solo DataArray ASCII, mentre i file XML con sezione binaria
    # "appended" (default di foamToVTK) non sono interpretabili. ASCII
    # costa spazio su disco, ma evita un viewer che non apre nulla.
    run_step(self, job_id, case_dir, "foamToVTK", ["foamToVTK", "-latestTime", "-ascii"])

    try:
        from mesh_export import export_mesh_preview

        vtk_files = sorted(case_dir.glob("VTK/**/*.vt*"))
        if vtk_files:
            # .glb (glTF binary) e' un file unico e autoconsistente;
            # l'export .gltf di VTK puo' riferirsi a un buffer esterno
            # che il browser non saprebbe dove scaricare.
            preview_stats = export_mesh_preview(
                vtk_files[-1], post_dir / "mesh_preview.glb"
            )
            mesh_report["preview"] = preview_stats
            (post_dir / "mesh_report.json").write_text(json.dumps(mesh_report, indent=2))
    except Exception as exc:
        # ponytail: il preview WebGL e' un extra visivo, non deve far
        # fallire il job di meshing se pyvista/vtk inciampa su un caso
        # limite (mesh degenere, 0 celle, ecc.) - la mesh e' comunque
        # generata e checkMesh ha comunque girato.
        mesh_report["preview_error"] = str(exc)
        (post_dir / "mesh_report.json").write_text(json.dumps(mesh_report, indent=2))

    return mesh_report


@celery.task(bind=True, name="tasks.generate_mesh_only")
def generate_mesh_only(self, case_id):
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

    with case_lock(case_id):
        mesh_report = _generate_mesh(self, job_id, case_dir, config)

    return {"status": "mesh_completed", "case_id": case_id, "mesh_report": mesh_report}


@celery.task(bind=True, name="tasks.run_openfoam_case")
def run_openfoam_case(self, case_id):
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

    # Un solo lock per meshing + solve + postprocessing: se il lock coprisse
    # solo il meshing, un secondo job potrebbe partire durante la
    # risoluzione e rifare clean_case sotto i piedi del solver.
    with case_lock(case_id):
        return _run_solver(self, job_id, case_dir, config, solver, processors)


def _run_solver(self, job_id: str, case_dir: Path, config: dict, solver: str, processors: int) -> dict:
    run_settings = config.get("run", {})

    mesh_report = _generate_mesh(self, job_id, case_dir, config)

    # ponytail: _generate_mesh restituisce (senza sollevare) quando la mesh
    # e' inutilizzabile, cosi' il job "solo mesh" puo' mostrare il motivo.
    # Ma una run completa non deve proseguire: prima lanciava comunque
    # decomposePar/solver su una mesh a 0 celle, con un errore molto piu'
    # criptico e minuti/ore dopo.
    if not mesh_report.get("mesh_valid", False):
        issues = "; ".join(mesh_report.get("quality_issues") or ["mesh non valida"])
        raise RuntimeError(f"Mesh non valida, simulazione non avviata: {issues}")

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

    vtk_args = ["foamToVTK", "-ascii"]
    if run_settings.get("vtk_all_times", False):
        vtk_args.append("-allTime")
    else:
        vtk_args.append("-latestTime")

    run_step(self, job_id, case_dir, "foamToVTK", vtk_args)

    post_dir = case_dir / "postProcessing"
    post_dir.mkdir(exist_ok=True)

    residuals = parse_residuals(case_dir)
    (post_dir / "residuals.json").write_text(json.dumps(residuals, indent=2))

    mesh_report = parse_check_mesh(case_dir)
    mesh_report["solver"] = solver
    mesh_report["processors"] = processors
    mesh_report["completed_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    # Anteprima per la dashboard (ROADMAP 5.2): extra visivo, non un passo
    # della simulazione. Se il render non e' disponibile (niente xvfb, niente
    # OpenGL, nessun campo) il job resta riuscito e il motivo finisce nel
    # report, che la UI puo' mostrare.
    try:
        from thumbnails import render_case_thumbnail

        mesh_report["thumbnail"] = render_case_thumbnail(case_dir)
    except Exception as exc:
        mesh_report["thumbnail_error"] = str(exc)

    (post_dir / "report.json").write_text(json.dumps(mesh_report, indent=2))

    return {
        "status": "completed",
        "case_id": case_dir.name,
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
    "foamToVTK": ["foamToVTK", "-latestTime", "-ascii"],
}

# comandi di ispezione rapida: se durano piu' di 2 minuti qualcosa non va
# (a differenza di una run solver, che puo' legittimamente durare ore).
TERMINAL_COMMAND_TIMEOUT_SECONDS = 120


@celery.task(bind=True, name="tasks.run_terminal_command")
def run_terminal_command(self, case_id, command_name):
    """Esegue un comando allowlisted nella directory del caso, riusando
    la stessa infrastruttura di run_step (log su file, cancellazione via
    redis, timeout, kill del process group) usata per mesh/solver.
    L'endpoint terminal.py era finora uno stub che non eseguiva nulla."""
    job_id = self.request.id
    case_dir = CASE_ROOT / case_id

    if not case_dir.exists():
        raise FileNotFoundError(f"Caso non trovato: {case_id}")

    if command_name not in ALLOWED_TERMINAL_COMMANDS:
        raise ValueError(f"Comando non consentito: {command_name!r}")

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