# OpenFOAM Web UI — Manuale utente

> 🇬🇧 [English version](../en/README.md) · [Tutorial](TUTORIAL.md) · [Architettura](ARCHITECTURE.md) · [API](API.md) · [Deploy](DEPLOY.md)

OpenFOAM Web UI e' un'applicazione web self-hosted per impostare, eseguire e
analizzare simulazioni [OpenFOAM](https://www.openfoam.com/) dal browser. Copre
aerodinamica esterna e scambio termico: casi stazionari e transitori,
incomprimibili e comprimibili, isotermi e con galleggiamento, fino a LES/DES e
flussi bifase con `interFoam`.

![Workspace](images/03-geometria-analisi.png)

## Indice

1. [Funzionalita'](#funzionalità)
2. [Requisiti](#requisiti)
3. [Installazione](#installazione)
4. [Configurazione](#configurazione)
5. [Il workspace](#il-workspace)
6. [Riferimento passo per passo](#riferimento-passo-per-passo)
7. [Viewer dei risultati](#viewer-dei-risultati)
8. [Accelerazione GPU (sperimentale)](#accelerazione-gpu-sperimentale)
9. [Verifica su macchina vera](#verifica-su-macchina-vera)
10. [Risoluzione dei problemi](#risoluzione-dei-problemi)
11. [Test e CI](#test-e-ci)
12. [Sicurezza](#sicurezza)
13. [Struttura del progetto](#struttura-del-progetto)
14. [Limiti noti](#limiti-noti)

## Funzionalita'

| Area | Cosa offre |
|---|---|
| Workspace | Tre pannelli: albero dei passi con icone di stato, viewport 3D persistente, pannello proprieta' ridimensionabile. Lo stato e' salvato per progetto (`ui_state.json`) con debounce e ripristinato al reload. |
| Geometria | Upload STL/OBJ/VTK/VTP, anteprima, statistiche, **analisi** (tenuta stagna, area frontale, controllo unita'), **riparazione**, numero di Reynolds, modello di turbolenza suggerito, altezza della prima cella per y⁺ = 1 e 30, dominio/celle suggeriti e **`locationInMesh` sicuro**. |
| Mesh | `blockMesh`, `snappyHexMesh` (raffinamento di superficie/volume, per distanza, box, strati limite) e `cfMesh` (`cartesianMesh`, dominio interno o esterno). Opzione **2D** e **wedge** solo con `blockMesh`. Parsing di `checkMesh`; mesh degeneri segnalate come non valide. cfMesh e' incluso nel pacchetto OpenFOAM ESI v2406 (`openfoam2406-default`), `worker/Dockerfile` verifica `cartesianMesh -help` in build e il job CI `cfmesh-runtime` esegue `cartesianMesh` + `checkMesh` su una STL demo nell'immagine finale; cfMesh e' verificato a runtime, non solo in build. |
| Fisica | Stazionario/transitorio, incomprimibile/comprimibile, isotermo/scambio termico, laminare, k-ω SST, k-ε, Spalart–Allmaras, LES (`WALE`, `Smagorinsky`) e DES (`kOmegaSSTDES`, `SpalartAllmarasDES`), libreria materiali, gravita', `interFoam` bifase. |
| Condizioni al contorno | Editor per patch, validato contro le patch realmente esistenti (HTTP 422 con l'elenco delle patch disponibili). |
| Solver | Solver in whitelist, seriale o MPI (`decomposePar`/`reconstructPar`), annullamento cooperativo del process group, timeout, lock Redis per caso. |
| Monitoraggio | Log e grafico dei residui *iniziali* in tempo reale via WebSocket (heartbeat 20 s, riconnessione con backoff, fallback a polling), storico run con stato persistito. La Dashboard mostra anche le **risorse** della macchina: CPU per core e per package fisico (multi-CPU), RAM, GPU (uso, VRAM, temperatura, potenza) e disco di `DATA_ROOT` (`GET /api/meta/resources`). |
| Risultati | Piano di taglio, clip, linee di flusso, isosuperfici lato server, colormap, slider del tempo, screenshot, export CSV, miniature automatiche in dashboard. Pannello **forze** con Cd/Cl/Cm, centro di pressione e bilanciamento; **confronto tra due run** e **report PDF**. |
| File | Esplora file, editor di testo per qualunque dizionario, download ZIP del caso (esclusi `VTK/` e `processor*/`), export CSV di forze e residui. |
| Accesso e lingua | Account locali con ruoli `admin`/`user`, condivisione dei casi, login con cookie HttpOnly, sessione in Redis (fallback in memoria), hash scrypt, limite tentativi con backoff, logout. UI e documentazione in **italiano e inglese** (selettore lingua in alto); errori strutturati `{detail, message, code, params}` tradotti dal frontend. |

## Requisiti

| Voce | Versione |
|---|---|
| Docker + plugin Compose | 24+ / v2 |
| Node.js (solo per sviluppo e test del frontend) | 22.12+ o 24 LTS |
| RAM | 8 GB minimo, 16 GB+ consigliati oltre ~5 M celle |
| Disco | 10 GB per le immagini + spazio per i casi |
| Browser | Chrome, Edge o Firefox recenti con WebGL 2 |

L'immagine del worker e' basata su **Ubuntu 26.04** con **OpenFOAM ESI v2406**
(`openfoam2406-default`). Le versioni OpenFOAM Foundation (es. 11) **non** sono
supportate: keyword dei dizionari e utility differiscono.

## Installazione

### Linux / macOS

```bash
git clone https://github.com/serpis172/openfoam-webui.git
cd openfoam-webui
cp .env.example .env
# modifica .env:
#   REDIS_PASSWORD  solo alfanumerica, es. `openssl rand -hex 16`
#   API_KEY         es. `openssl rand -hex 32`
#   AUTH_PASSWORD   password admin, attiva il login (consigliata)
bash scripts/setup.sh
```

`scripts/setup.sh` verifica Docker/Compose, costruisce le immagini (il frontend
viene costruito **dentro** l'immagine dell'API, quindi Node non serve sull'host)
e avvia lo stack. Apri <http://localhost:8000>; se hai impostato
`AUTH_PASSWORD` accedi come `AUTH_USERNAME` (default `admin`).

### Windows (WSL2)

1. Installa **Docker Desktop** e attiva *Use the WSL 2 based engine* e
   l'integrazione con la tua distribuzione Ubuntu.
2. Clona il repository **dentro il filesystem Linux** (`~/openfoam-webui`), non
   in `/mnt/c`: i bind mount su `/mnt/c` sono lenti e rompono il file watching.
3. Esegui i comandi della sezione Linux.

### Aggiornamento

```bash
git pull
docker compose up -d --build
```

I dati stanno nel volume Docker `cases` e non vengono toccati dalla
ricostruzione. Se una release rimuove file Python, ricostruisci con
`--no-cache` per evitare moduli vecchi.

## Configurazione

Tutte le impostazioni sono variabili d'ambiente lette da `.env`; il file
`.env.example` documenta ogni voce.

| Variabile | Default | Significato |
|---|---|---|
| `REDIS_PASSWORD` | — (richiesta) | Password Redis, solo caratteri alfanumerici (entra in un URL). |
| `API_KEY` | vuota | Chiave per script e CI (`X-API-Key`, primo messaggio WebSocket). Se impostata, la UI richiede un account. Non viene mai inclusa nel bundle JS. |
| `AUTH_MODE` | `auto` | `auto` attiva il login appena esiste una password, `password` lo forza, `off` lo disattiva. |
| `AUTH_USERNAME` / `AUTH_PASSWORD` / `AUTH_PASSWORD_HASH` | `admin` / vuote | Account amministratore di bootstrap; `_HASH` accetta un hash scrypt gia' calcolato. |
| `SESSION_TTL_HOURS` / `SESSION_COOKIE_SECURE` | `12` / `false` | Durata sessione; `true` solo con HTTPS. |
| `TRUSTED_PROXIES` | vuoto | IP/CIDR dei reverse proxy fidati per `X-Forwarded-For` nel rate limit. |
| `CSRF_ENABLED` | `true` | Controllo CSRF su POST/PUT/PATCH/DELETE. |
| `CORS_ORIGINS` | vuoto | Origini browser ammesse, separate da virgola; `*` solo in sviluppo. |
| `APP_ENV` | `development` | `production` richiede `API_KEY`, una credenziale e CORS senza `*`, chiude `/docs`, aggiunge HSTS. |
| `DATA_ROOT` | `/data` | Casi, `users.json`, report e `webui.db` (indice SQLite; in compose `/data`, volume `cases`). |
| `DATABASE_ENABLED` / `DATABASE_PATH` | `true` / vuoto | Indice SQLite di casi/run (`DATA_ROOT/webui.db` di default); `false` torna al solo `case.json`. |
| `LOG_FORMAT` | `text` | `json` produce log JSON con `request_id` (header `X-Request-ID`). |
| `MIN_FREE_MB` | `1024` | Sotto questo spazio libero `/api/health` segnala `disk.low_space`. |
| `MAX_UPLOAD_MB` / `MAX_CASES` | `2048` / `100` | Limite del singolo file e numero massimo di casi. |
| `MAX_CASE_STORAGE_MB` / `MAX_TOTAL_STORAGE_MB` | `4096` / `0` | Quote di archiviazione (0 = illimitata); oltre la quota upload **507**. |
| `RESULTS_CACHE_MAX_ENTRIES` / `RESULTS_CACHE_BUDGET_MB` | `4` / `1024` | Cache LRU delle mesh VTK nell'API. |
| `CASE_TTL_DAYS` / `CASE_CLEANUP_INTERVAL_SECONDS` | `30` / `3600` | Pulizia automatica dei casi vecchi nel beat del worker e intervallo tra i giri (0 = disattivata). |
| `JOB_TIMEOUT_SECONDS` / `JOB_RATE_LIMIT_PER_MINUTE` | `86400` / `10` | Timeout di un job e avvii massimi per caso al minuto (**429**). |
| `DEFAULT_PROCESSORS` | `4` | Numero di processori MPI predefinito. |
| `ENABLE_TERMINAL` | `false` | Terminale con whitelist fissa. |
| `ALLOWED_GEOMETRY_EXTENSIONS` | `.stl,.obj,.vtk,.vtp` | Estensioni geometriche ammesse per upload e riparazione. |

## Il workspace

* **Intestazione** — selettore lingua IT/EN, stato di salvataggio (*Salvato* /
  *Salvataggio…*), tema, command palette (`Ctrl+K`), voce utenti (admin) e
  logout.
* **Sinistra — albero dei passi.** Geometria → Mesh → Fisica → Condizioni al
  contorno → Simulazione → Risultati → File. Icone: completato, attenzione
  (mesh non valida, run fallita), spinner per job in corso, da fare.
* **Centro — viewport.** Sempre visibile: STL con dominio e seed, mesh generata
  o risultati. Toolbar: wireframe, overlay dominio/seed, reset vista, screenshot
  PNG.
* **Destra — proprieta'.** Form del passo corrente, ridimensionabile.

## Riferimento passo per passo

### 1. Geometria

Carica un file geometrico (drag & drop). **Analisi e suggerimenti**:

1. Inserisci la velocita' della corrente (flusso lungo **+X**).
2. **Analizza** → metriche, Reynolds, regime, modello suggerito, altezza prima
   cella, bloccaggio e avvisi (superficie aperta, normali invertite, unita' in
   millimetri).
3. **Ripara** chiude i buchi piccoli, riallinea le normali e rimuove le facce
   degeneri; l'originale resta in `constant/triSurface/.original/`.
4. **Applica suggerimenti** compila dominio, celle, raffinamento di superficie,
   spessore del primo strato, modello di turbolenza e punto di seed.

### 2. Mesh

* **blockMesh** — box strutturato uniforme, non richiede STL.
* **snappyHexMesh** — castellated + snap (+ layers) attorno allo STL. Il punto
  di seed (`locationInMesh`) deve stare nel fluido e fuori dal solido.
* **cfMesh** — `cartesianMesh` dallo STL, dominio interno o esterno, dimensione
  massima e minima di cella. Il binario e' incluso nel pacchetto OpenFOAM ESI
  v2406 (`openfoam2406-default`); `worker/Dockerfile` verifica `cartesianMesh
  -help` in build e il job CI `cfmesh-runtime` esegue `cartesianMesh` +
  `checkMesh` su una STL demo dentro l'immagine finale.
* **2D / wedge** — solo con `blockMesh`: patch `front`/`back` `empty` o `wedge`.
* **Genera mesh** esegue `blockMesh`/`snappyHexMesh`/`cartesianMesh`,
  `checkMesh` e `foamToVTK`. Una mesh vuota o con celle invertite mostra un
  riquadro rosso con il motivo, non un crash.

### 3. Fisica

Scegli analisi, comprimibilita', modello termico, turbolenza e materiale. Il
solver deriva dalle scelte (`simpleFoam`, `pimpleFoam`, `rhoSimpleFoam`,
`rhoPimpleFoam`, `buoyantSimpleFoam`, `buoyantPimpleFoam`, `interFoam`, ...).
Per `interFoam` vengono generati `alpha.water`, `transportProperties` bifase e
`setFieldsDict`, con `setFields` prima del solver.

### 4. Condizioni al contorno

Le patch derivano dalla mesh (o dai dizionari generati): tipicamente `inlet`,
`outlet`, `walls` e il corpo con il nome dell'STL. Una patch inesistente viene
rifiutata con l'elenco delle patch valide.

### 5. Simulazione

Controlla velocita' in ingresso, iterazioni e *Riparti da zero*, poi **Avvia**.
Il grafico mostra i residui **iniziali**; **Annulla** ferma l'intero process
group; mentre un job gira il caso e' bloccato (**409**). Lo storico run permette
di riaprire una run, confrontarne due e scaricare il report PDF.

### 6. Risultati

Vedi la sezione [Viewer dei risultati](#viewer-dei-risultati).

### 7. File

**File** elenca tutto cio' che il generatore ha scritto (`system/controlDict`,
`fvSchemes`, `fvSolution`, `snappyHexMeshDict`, ...). Puoi modificare e salvare
un file; salvare di nuovo la configurazione da Mesh/Fisica rigenera i dizionari
e sovrascrive le modifiche manuali. Gli upload sono bloccati mentre un job gira;
`ui_state.json` e' escluso perche' OpenFOAM non lo legge.

## Viewer dei risultati

* Campi scalari/vettoriali del volume VTK convertito dal server; il browser
  colora con colormap e range regolabili (istantaneo).
* Superficie, piano di taglio (posizione 0–1 lungo x/y/z), clip, linee di flusso
  (seed 2–30), isosuperficie di un campo a un valore scelto.
* Slider del tempo, range manuale per confrontare run diverse, screenshot PNG,
  export CSV di **forze** e **residui**.
* **Forze e coefficienti**: Cd, Cl, Cm nel tempo, centro di pressione e
  bilanciamento; i riferimenti (velocita', area, densita', corda, assi) si
  possono correggere nel pannello.
* **Confronto run**: due run archiviate con residui e forze affiancati.
* **Report PDF** del caso (mesh, boundary condition, residui, Cd/Cl/Cm).
* Le miniature in dashboard sono generate dal worker con `xvfb-run`.

## Accelerazione GPU (sperimentale)

`docker-compose.gpu.yml` usa `worker/Dockerfile.gpu`
(`nvidia/cuda:13.5.0-devel-ubuntu22.04`) con [OGL](https://github.com/hpsim/OGL).
E' un percorso sperimentale: la base non e' allineata all'immagine worker
principale, cfMesh non e' incluso e i tempi non sono stati misurati su GPU
reale. `scripts/gpu_benchmark.py` confronta gli executor `none`/`omp`/`cuda` via
API su una macchina con GPU.

## Verifica su macchina vera

`scripts/real_machine_check.py` esegue 14 controlli via HTTP sullo stack
avviato: salute, login, creazione caso, salvataggio configurazione, upload STL,
meshing reale, qualita' mesh, solver, residui, forze/centro di pressione, log e
ricerca, download ZIP, pulizia. Scrive un rapporto Markdown in `reports/`.

```bash
make build && make up
python3 scripts/real_machine_check.py --stl examples/cubo.stl --mesh cfMesh --cleanup
# oppure, senza STL, un controllo base con blockMesh:
make check-real
# oppure con STL:
make check-real STL=examples/cubo.stl MESH=cfMesh
```

Lo script legge `.env` per credenziali e `API_KEY`, si adatta a
`/api/auth/mode`, mostra `code` e `params` degli errori strutturati, allega la
coda dei log del caso quando un job fallisce e include i log dei container
(`docker compose logs --tail`) se un controllo fallisce. Per i crash con
segnale (es. `blockMesh` con `rc=-11`, SIGSEGV) aggiunge suggerimenti su ASLR e
librerie. Un `SIGSEGV` senza output puo' anche venire da uno script che passa
parametri posizionali a `source` di `etc/bashrc`: OpenFOAM inoltra `"$@"` a
`config.sh/setup` e, se in `$1` resta il percorso di bashrc, richiama se stesso
fino a esaurire lo stack. Il wrapper del worker e dei test azzera i parametri
prima di `source`.

## Risoluzione dei problemi

### Setup e avvio

| Sintomo | Causa e rimedio |
|---|---|
| `make up` non risponde | `make logs`; controlla che `.env` abbia `REDIS_PASSWORD`. |
| `/api/health` ha `worker: false` | Il worker non si e' registrato: `docker compose logs worker`, spesso un errore di import o Redis non raggiungibile. |
| Login rifiutato sempre | Con `AUTH_COOKIE_SECURE=true` su HTTP il cookie non viene inviato: riportalo a `false` o usa HTTPS. |
| 403 `csrf.blocked` | Stai chiamando l'API da un'altra origine senza `X-CSRF-Token` o `X-API-Key`: usa uno script con chiave o aggiungi l'origine a `CORS_ORIGINS`. |

### Meshing

| Sintomo | Causa e rimedio |
|---|---|
| Mesh con 0 celle | `locationInMesh` dentro il solido o dominio che non interseca l'STL: applica i suggerimenti di Geometria. |
| Job fallito con `cartesianMesh: command not found` | Immagine worker vecchia: ricostruisci con `docker compose build --no-cache worker`. |
| Job fallito con `rc=-11` e log vuoto | SIGSEGV: controlla `ldd $(which blockMesh)` con l'ambiente OpenFOAM caricato e che il wrapper non passi argomenti a `source` di bashrc. Se resta, prova `sudo sysctl -w vm.mmap_rnd_bits=28` o `setarch $(uname -m) -R <comando>`. |
| 507 `storage.quota_exceeded` | Aumenta `MAX_CASE_STORAGE_MB`/`MAX_TOTAL_STORAGE_MB` o elimina file/vecchi casi. |

### Simulazione

| Sintomo | Causa e rimedio |
|---|---|
| Divergenza alle prime iterazioni | Riduci la non-ortogonalita', controlla i valori in ingresso, parti con schemi del primo ordine. |
| Niente in Risultati | La run e' fallita prima di `foamToVTK`; leggi il log in Simulazione o scarica il log intero. |
| Forze senza campioni | Manca il function object `forces` o non ha girato: verifica in Fisica/Simulazione. |

## Test e CI

```bash
# backend (pytest; i test di integrazione veri sono in backend/tests/integration)
cd backend && pip install -r requirements-dev.txt && pytest tests -q
# worker (miniature sotto display virtuale)
cd worker && pip install -r requirements-dev.txt && xvfb-run -a pytest tests -q
# frontend
cd frontend && npm ci && npm run typecheck && npm run lint && npm test
```

La CI (`.github/workflows/ci.yml`) esegue `lint` (ruff), `backend` (soglia
copertura 80%), `worker` (copertura su tutti i moduli Python del worker, soglia
85%), `frontend` su Node 22 e 24, i test di integrazione con OpenFOAM ESI 2406,
e2e Playwright + axe, build Docker e audit settimanale delle dipendenze. Il job
`openfoam-integration` gira su Ubuntu con OpenFOAM installato dal repository
ufficiale; se i test falliscono, l'estratto del log viene pubblicato come
annotazione del run. I test di integrazione usano `OPENFOAM_BASHRC`: senza
quella variabile sono saltati; in CI lo skip e' considerato un errore.

## Sicurezza

* Login opzionale con account locali (scrypt, ruoli `admin`/`user`,
  condivisione casi); sessione in Redis con cookie HttpOnly, `auth_version` per
  revocare le sessioni, rate limit per IP + username con backoff, CSRF.
* `API_KEY` per script/CI con confronto a tempo costante; WebSocket autenticata
  con il primo messaggio, mai nella URL.
* Tutti i percorsi passano da `safe_join`; gli id caso sono validati.
* Solver e comandi del terminale sono in whitelist; nessuna shell.
* Valori nei dizionari OpenFOAM tipizzati o in whitelist e riletti con foamlib.
* Upload atomici con limiti di estensione, dimensione e quota; CORS
  configurabile; header di sicurezza; `/docs` chiuso in produzione.
* Il terminale e' spento di default.

## Struttura del progetto

```
backend/   API FastAPI (routers, models, foam_templates/, stl_geometry.py, results_service.py)
worker/    Worker Celery (tasks.py, pipeline, postprocessing, lock, export mesh, miniature)
frontend/  React + Vite + three.js (features, stores, hooks, i18n IT/EN)
scripts/   setup.sh, backup.sh, cleanup.sh, real_machine_check.py, demo_data.py, gpu_benchmark.py
docs/      it/, en/, images/, archive/
```

## Limiti noti

* **cfMesh**: incluso nel pacchetto OpenFOAM ESI v2406
  (`openfoam2406-default`); `worker/Dockerfile` verifica `cartesianMesh -help`
  in build e il job CI `cfmesh-runtime` esegue `cartesianMesh` + `checkMesh` su
  una STL demo nell'immagine finale. L'immagine GPU non lo include.
* **GPU**: percorso sperimentale non misurato su hardware reale e non allineato
  alla base dell'immagine worker.
* **Risultati in memoria**: la cache LRU e' configurabile (voci e budget), ma
  volumi enormi richiedono RAM adeguata (`mem_limit` 8 GB per l'API).
* **Worker**: `--concurrency=2`, quindi due casi diversi in parallelo; due job
  sullo stesso caso sono sempre esclusi dal lock. I job MPI condividono gli 8
  CPU del container.
* **Account**: gestiti da Impostazioni → Utenti (solo admin). SSO/LDAP e
  permessi per singolo file richiedono un reverse proxy autenticante; non ci
  sono selezioni nominate o raffinamenti per regione dal viewport 3D.
* **Template di progetto**: cambiano solver e fisica iniziale; boundary
  condition e mesh non sono precompilate, vanno riviste prima di generare.
* **Lingua**: UI e documentazione sono bilingui IT/EN; i messaggi `detail` del
  backend restano in italiano (il frontend usa `code` per tradurli).
