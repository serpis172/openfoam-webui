# OpenFOAM Web UI — Manuale utente

<img src="../images/logo.svg" alt="Logo OpenFOAM Web UI" width="112" height="84" />

> 🇬🇧 [English version](../en/README.md) · [Tutorial](TUTORIAL.md) · [Architettura](ARCHITECTURE.md) · [API](API.md) · [Deploy](DEPLOY.md)

OpenFOAM Web UI è un'applicazione web self-hosted per impostare, eseguire e
analizzare simulazioni [OpenFOAM](https://www.openfoam.com/) dal browser.
Copre aerodinamica esterna e scambio termico: casi stazionari e transitori,
incomprimibili e comprimibili, isotermi e con galleggiamento, fino a LES/DES.
Il backend supporta anche il multifase con `interFoam`, ma l'interfaccia per i
parametri bifase non è ancora esposta (vedi [Limiti noti](#limiti-noti)).

![Workspace](images/03-geometria-analisi.png)

## Indice

1. [Funzionalità](#funzionalità)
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

## Funzionalità

| Area | Cosa offre |
|---|---|
| Workspace | Tre pannelli: albero dei passi con icone di stato, viewport 3D persistente, pannello proprietà ridimensionabile. Lo stato del progetto è salvato sul server (`ui_state.json`) con debounce e ripristinato al reload; salvataggio ed errori sono distinti (404 vs errore reale, con Riprova). |
| Geometria | Upload con trascinamento, anteprima 3D, statistiche, **analisi** (tenuta stagna, area frontale, controllo unità), **riparazione**, numero di Reynolds, modello di turbolenza suggerito, altezza della prima cella per y⁺ = 1 e 30, dominio/celle suggeriti e **`locationInMesh` sicuro**. Selezioni nominate delle patch e regioni di raffinamento create selezionando facce nel viewport. |
| Mesh | `blockMesh`, `snappyHexMesh` (raffinamento di superficie/volume, per distanza, box e strati limite) e `cfMesh` (`cartesianMesh`, dominio interno o esterno). Opzione **2D** e **wedge** solo con `blockMesh`. Parsing di `checkMesh`; mesh degeneri segnalate come non valide con il motivo. cfMesh è incluso nel pacchetto OpenFOAM ESI v2406 (`openfoam2406-default`), `worker/Dockerfile` verifica `cartesianMesh -help` in build e il job CI `cfmesh-runtime` esegue `cartesianMesh` + `checkMesh` su una STL demo nell'immagine finale; cfMesh è verificato a runtime, non solo in build. |
| Fisica | Stazionario/transitorio, incomprimibile/comprimibile, isotermo/scambio termico, laminare, k-ω SST, k-ε, Spalart–Allmaras, LES (`WALE`, `Smagorinsky`) e DES (`kOmegaSSTDES`, `SpalartAllmarasDES`), libreria materiali, gravità. Il solver deriva dalle scelte. |
| Condizioni al contorno | Editor per patch, validato contro le patch realmente esistenti (HTTP 422 con l'elenco delle patch disponibili). Tipi offerti: `velocityInlet`, `pressureInlet`, `pressureOutlet`, `flowRateInlet`, `wall`, `movingWall`, `noSlipWall`, `slipWall`, `symmetry`, `empty` (2D), `wedge`, `cyclic`. `cyclic` non è ancora configurabile al salvataggio (serve `neighbourPatch`). |
| Solver | Nove solver in whitelist (`simpleFoam`, `pimpleFoam`, `interFoam`, `pisoFoam`, `icoFoam`, `rhoSimpleFoam`, `rhoPimpleFoam`, `buoyantSimpleFoam`, `buoyantPimpleFoam`), seriale o MPI (`decomposePar`/`reconstructPar`), annullamento cooperativo del process group, timeout, lock per caso. |
| Monitoraggio | Log e grafico dei residui *iniziali* in tempo reale via WebSocket (heartbeat 20 s, riconnessione con backoff, fallback a polling), storico run con stato persistito. La Dashboard mostra le **risorse** della macchina: CPU per core e per package fisico, RAM, GPU (uso, VRAM, temperatura, potenza) e disco di `DATA_ROOT` (`GET /api/meta/resources`). |
| Risultati | Piano di taglio, clip, linee di flusso, isosuperfici lato server, colormap, slider del tempo, screenshot PNG, export CSV, miniature automatiche in dashboard. Pannello **forze** con Cd/Cl/Cm, centro di pressione e bilanciamento; **confronto tra due run**; **report PDF**. |
| File | Esplora file con filtro e pagine, editor di testo per qualunque dizionario, download ZIP del caso (esclusi `VTK/`, `processor*/` e miniature), export CSV di forze e residui. |
| Progetti | Dashboard con progetti recenti e preferiti, run in corso, azioni rapide, stato del sistema e monitoraggio risorse; ricerca con debounce; viste griglia/lista; template di progetto che precompilano solver, condizioni al contorno, mesh e parametri di run iniziali; clonazione, rinomina ed eliminazione. |
| Accesso e lingua | Account locali con ruoli `admin`/`user`, condivisione dei casi, login con cookie HttpOnly, sessione in Redis (fallback in memoria), hash scrypt, limite tentativi con backoff, logout, revoca sessioni. UI e documentazione in **italiano e inglese**; errori strutturati `{detail, message, code, params}` tradotti dal frontend per i codici noti. |

## Requisiti

| Voce | Versione |
|---|---|
| Docker + plugin Compose | 24+ / v2 |
| Node.js (solo per sviluppo e test del frontend) | 22.12+ o 24 LTS |
| RAM | 8 GB minimo, 16 GB+ consigliati oltre ~5 M celle |
| Disco | 10 GB per le immagini + spazio per i casi |
| Browser | Chrome, Edge o Firefox recenti con WebGL 2 |

L'immagine del worker è basata su **Ubuntu 26.04** con **OpenFOAM ESI v2406**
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
`AUTH_PASSWORD` accedi come `AUTH_USERNAME` (default `admin`). Gli altri utenti
si creano da **Impostazioni → Utenti** (solo amministratori).

Avvio, arresto e riavvio dell'intero stack con un comando:

```bash
./scripts/webui.sh start     # avvia WebUI e tutti i componenti
./scripts/webui.sh stop      # ferma tutto (i dati restano nei volumi Docker)
./scripts/webui.sh restart   # riavvia tutto
./scripts/webui.sh status    # stato dei container
./scripts/webui.sh logs      # segue i log
```

`make start`, `make stop` e `make restart` sono scorciatoie. Gli amministratori
hanno anche **Riavvia WebUI** / **Arresta WebUI** in **Impostazioni → Controllo
servizi WebUI**; l'API usa il socket Docker montato da Compose
(`WEBUI_CONTROL_ENABLED=true` di default, `false` per disattivare).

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
`.env.example` documenta ogni voce. `REDIS_URL` e `CASE_ROOT` non servono con
Docker Compose: vengono derivati in `docker-compose.yml` da `REDIS_PASSWORD` e
`DATA_ROOT`. `CASE_ROOT` è usato solo dal worker e non è un'impostazione
dell'API.

| Variabile | Default | Significato |
|---|---|---|
| `REDIS_PASSWORD` | — (richiesta) | Password Redis, solo caratteri alfanumerici (entra in un URL). |
| `API_KEY` | vuota | Chiave per script e CI (`X-API-Key`, primo messaggio WebSocket). Se impostata, la UI richiede un account. Non viene mai inclusa nel bundle JS. Ha permessi da amministratore. |
| `AUTH_MODE` | `auto` | `auto` attiva il login appena esiste una password o un utente, `password` lo forza, `off` lo disattiva. |
| `AUTH_USERNAME` / `AUTH_PASSWORD` / `AUTH_PASSWORD_HASH` | `admin` / vuote | Account amministratore di bootstrap; `_HASH` accetta un hash scrypt già calcolato. |
| `SESSION_TTL_HOURS` / `SESSION_COOKIE_SECURE` | `12` / `false` | Durata sessione; `true` solo con HTTPS. |
| `TRUSTED_PROXIES` | vuoto | IP/CIDR dei reverse proxy fidati per `X-Forwarded-For` nel rate limit. |
| `CSRF_ENABLED` | `true` | Controllo CSRF su POST/PUT/PATCH/DELETE. |
| `CORS_ORIGINS` | vuoto | Origini browser ammesse, separate da virgola; `*` solo in sviluppo. |
| `APP_ENV` | `development` | `production` richiede `API_KEY`, una credenziale e CORS senza `*`, chiude `/docs`, aggiunge HSTS. |
| `DATA_ROOT` | `/data` | Casi, `users.json`, report e `webui.db` (in compose `/data`, volume `cases`). |
| `DATABASE_ENABLED` / `DATABASE_PATH` | `true` / vuoto | Indice SQLite di casi/run (`DATA_ROOT/webui.db` di default); `false` torna al solo `case.json`. |
| `LOG_FORMAT` | `text` | `json` produce log JSON con `request_id` (header `X-Request-ID`). |
| `MIN_FREE_MB` | `1024` | Sotto questo spazio libero `/api/health` segnala `disk.low_space`. |
| `MAX_UPLOAD_MB` / `MAX_CASES` | `2048` / `100` | Limite del singolo file e numero massimo di casi. |
| `MAX_CASE_STORAGE_MB` / `MAX_TOTAL_STORAGE_MB` | `4096` / `0` | Quote di archiviazione (0 = illimitata); oltre la quota upload **507**. |
| `RESULTS_CACHE_MAX_ENTRIES` / `RESULTS_CACHE_BUDGET_MB` | `4` / `1024` | Cache LRU delle mesh VTK nell'API. |
| `CASE_TTL_DAYS` / `CASE_CLEANUP_INTERVAL_SECONDS` | `30` / `3600` | Pulizia automatica dei casi vecchi nel beat del worker e intervallo tra i giri (0 = disattivata). |
| `JOB_TIMEOUT_SECONDS` / `JOB_RATE_LIMIT_PER_MINUTE` | `86400` / `10` | Timeout di un job e avvii massimi per caso al minuto (**429**). |
| `DEFAULT_PROCESSORS` | `4` | Numero di processori MPI predefinito. |
| `ENABLE_TERMINAL` | `false` | Terminale con whitelist fissa (API only: nessuna UI). |
| `ALLOWED_GEOMETRY_EXTENSIONS` | `.stl,.obj,.vtk,.vtp` | Estensioni ammesse per upload e riparazione; analisi e anteprima sono complete solo per STL. |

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
* **Destra — proprietà.** Form del passo corrente, ridimensionabile.

## Riferimento passo per passo

### 1. Geometria

Carica un file geometrico (drag & drop). Il formato supportato dal backend è
controllato da `ALLOWED_GEOMETRY_EXTENSIONS` (default `.stl,.obj,.vtk,.vtp`).
Anteprima, rinomina e analisi completa lavorano **solo su file STL**: carica un
STL chiuso in metri, centrato vicino all'origine, con flusso lungo +X.

**Analisi e suggerimenti:**

1. Inserisci la velocità della corrente (flusso lungo **+X**).
2. **Analizza** → metriche, Reynolds, regime, modello suggerito, altezza prima
   cella, bloccaggio e avvisi (superficie aperta, normali invertite, unità in
   millimetri).
3. **Ripara** chiude i buchi piccoli, riallinea le normali e rimuove le facce
   degeneri; l'originale resta in `constant/triSurface/.original/`.
4. **Applica suggerimenti** compila dominio, celle, raffinamento di superficie,
   spessore del primo strato, modello di turbolenza e punto di seed. Le
   coordinate consigliate del dominio sono intere (minimo per difetto, massimo
   per eccesso) così il box contiene sempre la geometria; ogni campo numerico
   accetta al massimo 3 decimali (virgola o punto, es. `2,435`). I campi di
   rotazione/spostamento e il fattore di scala si azzerano dopo una
   trasformazione riuscita.
5. **Selezioni nominate e raffinamenti**: selezionando facce nel viewport si
   creano selezioni nominate delle patch e regioni di raffinamento per il
   mesher; restano salvate nello stato del progetto.

### 2. Mesh

* **blockMesh** — box strutturato uniforme, non richiede STL.
* **snappyHexMesh** — castellated + snap (+ layers) attorno allo STL. Il punto
  di seed (`locationInMesh`) deve stare nel fluido e fuori dal solido.
* **cfMesh** — `cartesianMesh` dallo STL, dominio interno o esterno, dimensione
  massima e minima di cella. Il binario è incluso nel pacchetto OpenFOAM ESI
  v2406 (`openfoam2406-default`); `worker/Dockerfile` verifica `cartesianMesh
  -help` in build e il job CI `cfmesh-runtime` esegue `cartesianMesh` +
  `checkMesh` su una STL demo dentro l'immagine finale.
* **2D / wedge** — solo con `blockMesh`: patch `front`/`back` `empty` o `wedge`.
* **Genera mesh** esegue `blockMesh`/`snappyHexMesh`/`cartesianMesh`,
  `checkMesh` e `foamToVTK`. Una mesh vuota o con celle invertite mostra un
  riquadro rosso con il motivo, non un crash.
* **Dominio** è organizzato per asse (X, Y, Z) con Min e Max affiancati (più
  lo spessore Z per casi 2D/wedge). La barra di avanzamento resta sulla fase
  Mesh anche cambiando sezione o ricaricando; mostra la coda del log in diretta
  e avvisa se il worker non è attivo. La leggenda XYZ nel viewport mostra sia
  `+` sia `−`: un clic su un'etichetta orienta la camera su quell'asse.

### 3. Fisica

Scegli analisi, comprimibilità, modello termico, turbolenza e materiale. Il
solver deriva dalle scelte: `simpleFoam` (stazionario incomprimibile),
`pimpleFoam` (transitorio incomprimibile), `rhoSimpleFoam`/`rhoPimpleFoam`
(comprimibile), `buoyantSimpleFoam`/`buoyantPimpleFoam` (scambio termico),
`pisoFoam`/`icoFoam` per casi transitori semplici. I solver `buoyant`
accettano solo il materiale Aria in questa versione. `interFoam` è nella
whitelist e il backend genera `alpha.water`, `transportProperties` bifase e
`setFieldsDict`, ma manca ancora il pannello UI per sceglierlo e per i
parametri bifase (vedi [Limiti noti](#limiti-noti)).

### 4. Condizioni al contorno

Le patch derivano dalla mesh (o dai dizionari generati): tipicamente `inlet`,
`outlet`, `walls` e il corpo con il nome dell'STL. Una patch inesistente viene
rifiutata con l'elenco delle patch valide. Il tipo `cyclic` è mostrato tra le
opzioni ma il salvataggio lo rifiuta finché non è configurabile la patch
accoppiata (`neighbourPatch`): usa un altro tipo. Le card **Patch del caso**
elencano tutte le patch: passando il mouse su una card o su una riga della
tabella si evidenziano le facce corrispondenti nel viewport (inlet = x-min,
outlet = x-max, pareti = facce laterali); un clic apre il dialog precompilato
con patch, tipo e velocità/pressione di default.

### 5. Simulazione

Controlla velocità in ingresso, iterazioni e *Riparti da zero*, poi **Avvia**.
Il grafico mostra i residui **iniziali**; **Annulla** ferma l'intero process
group; mentre un job gira il caso è bloccato (**409**). Lo storico run permette
di riaprire una run, confrontarne due e scaricare il report PDF.

### 6. Risultati

Vedi la sezione [Viewer dei risultati](#viewer-dei-risultati).

### 7. File

**File** elenca tutto ciò che il generatore ha scritto (`system/controlDict`,
`fvSchemes`, `fvSolution`, `snappyHexMeshDict`, ...), con filtro e pagine.
Puoi modificare e salvare un file; salvare di nuovo la configurazione da
Mesh/Fisica rigenera i dizionari e sovrascrive le modifiche manuali. Gli upload
sono bloccati mentre un job gira; `ui_state.json` è escluso perché OpenFOAM non
lo legge.

## Viewer dei risultati

* Campi scalari/vettoriali del volume VTK convertito dal server; il browser
  colora con colormap e range regolabili (istantaneo).
* Superficie, piano di taglio (posizione 0–1 lungo x/y/z), clip, linee di flusso
  (seed 2–30), isosuperficie di un campo a un valore scelto.
* Slider del tempo, range manuale per confrontare run diverse, screenshot PNG,
  export CSV di **forze** e **residui**.
* **Forze e coefficienti**: Cd, Cl, Cm nel tempo, centro di pressione e
  bilanciamento; i riferimenti (velocità, area, densità, corda, assi) si
  possono correggere nel pannello. I valori iniziali del pannello sono
  velocità dal caso e area = 1 m², densità = 1.225 kg/m³, corda = 1 m finché
  non li correggi (anche il report PDF usa area e corda = 1 se non specificate).
* **Confronto run**: due run archiviate con residui e forze affiancati.
* **Report PDF** del caso (mesh, boundary condition, residui, Cd/Cl/Cm).
* Le miniature in dashboard sono generate dal worker con `xvfb-run`.

## Accelerazione GPU (sperimentale)

`docker-compose.gpu.yml` usa `worker/Dockerfile.gpu`
(`nvidia/cuda:13.5.0-devel-ubuntu22.04`) con [OGL](https://github.com/hpsim/OGL).
È un percorso sperimentale: la base non è allineata all'immagine worker
principale, cfMesh non è incluso e i tempi non sono stati misurati su GPU
reale. `scripts/gpu_benchmark.py` confronta gli executor `none`/`omp`/`cuda` via
API su una macchina con GPU.

## Verifica su macchina vera

`scripts/real_machine_check.py` esegue 14 controlli via HTTP sullo stack
avviato: salute, login, creazione caso, salvataggio configurazione, upload STL,
meshing reale, qualità mesh, solver, residui, forze/centro di pressione, log e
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
librerie. Un `SIGSEGV` senza output può anche venire da uno script che passa
parametri posizionali a `source` di `etc/bashrc`: OpenFOAM inoltra `"$@"` a
`config.sh/setup` e, se in `$1` resta il percorso di bashrc, richiama se stesso
fino a esaurire lo stack. Il wrapper del worker e dei test azzera i parametri
prima di `source`.

## Risoluzione dei problemi

### Setup e avvio

| Sintomo | Causa e rimedio |
|---|---|
| `make up` non risponde | `make logs`; controlla che `.env` abbia `REDIS_PASSWORD`. |
| `/api/health` ha `worker: false` | Il worker non si è registrato: `docker compose logs worker`, spesso un errore di import o Redis non raggiungibile. |
| `/api/health` ha `status: degraded` | `disk.writable` è falso: il volume `DATA_ROOT` non è scrivibile (permessi/utente container). |
| Login rifiutato sempre | Con `SESSION_COOKIE_SECURE=true` su HTTP il cookie non viene inviato: riportalo a `false` o usa HTTPS. |
| 403 `csrf.blocked` | Stai chiamando l'API da un'altra origine senza `X-CSRF-Token` o `X-API-Key`: usa uno script con chiave o aggiungi l'origine a `CORS_ORIGINS`. |
| 429 al login | Troppi tentativi: aspetta il tempo di `Retry-After`; dietro proxy imposta `TRUSTED_PROXIES` per usare l'IP reale del client. |
| Lista utenti 403 nella condivisione | Solo gli amministratori possono elencare gli utenti: un proprietario non admin oggi non può condividere dalla UI (finding F2 in `ROADMAP.md` §17). |
| Login in inglese ma errori in italiano | Alcuni codici errore non hanno ancora una traduzione in `frontend/src/lib/apiErrors.ts` (finding F7 in `ROADMAP.md` §17). |

### Meshing

| Sintomo | Causa e rimedio |
|---|---|
| Mesh con 0 celle | `locationInMesh` dentro il solido o dominio che non interseca l'STL: applica i suggerimenti di Geometria. |
| Job fallito con `cartesianMesh: command not found` | Immagine worker vecchia: ricostruisci con `docker compose build --no-cache worker`. |
| Job fallito con `rc=-11` e log vuoto | SIGSEGV: controlla `ldd $(which blockMesh)` con l'ambiente OpenFOAM caricato e che il wrapper non passi argomenti a `source` di bashrc. Se resta, prova `sudo sysctl -w vm.mmap_rnd_bits=28` o `setarch $(uname -m) -R <comando>`. |
| Upload rifiutato con `geometry.extension` | Estensione fuori da `ALLOWED_GEOMETRY_EXTENSIONS` (default `.stl,.obj,.vtk,.vtp`). |
| 507 `storage.quota_exceeded` | Aumenta `MAX_CASE_STORAGE_MB`/`MAX_TOTAL_STORAGE_MB` o elimina file/vecchi casi. |

### Simulazione e risultati

| Sintomo | Causa e rimedio |
|---|---|
| Divergenza alle prime iterazioni | Riduci la non-ortogonalità, controlla i valori in ingresso, parti con schemi del primo ordine. |
| Niente in Risultati | La run è fallita prima di `foamToVTK`; leggi il log in Simulazione o scarica il log intero. |
| Forze senza campioni | Manca il function object `forces` o non ha girato: verifica in Fisica/Simulazione. |
| Coefficienti forze inattesi | Area, densità e corda nel pannello Forze partono dai riferimenti del caso (default 1, 1.225 e 1 se assenti): controlla i valori in Fisica. |
| Min/max dei campi non cambiano al cambio tempo | La query `res-fields` usa il tempo selezionato (F1 risolto nel 17° ciclo): verifica che il passo temporale sia cambiato e ricarica i risultati. |

## Test e CI

```bash
# backend (pytest; i test di integrazione veri sono in backend/tests/integration)
cd backend && pip install -r requirements-dev.txt && pytest tests -q
# worker (miniature sotto display virtuale)
cd worker && pip install -r requirements-dev.txt && xvfb-run -a pytest tests -q
# frontend
cd frontend && npm ci && npm run typecheck && npm run lint && npm test
```

La CI (`.github/workflows/ci.yml`) esegue: `lint` (`ruff check`, `ruff format --check`
e `mypy` sui moduli core: `constants`, `errors`, `fsutil`, `case_lock`,
`file_locking`), `backend` (pytest),
`worker` (pytest sotto `xvfb-run` con copertura su tutti i moduli del worker),
le immagini Docker installano da `requirements.lock` (pin diretti, versioni
condivise allineate tra backend e worker).
`frontend` (Node 22 e 24: typecheck, eslint, vitest, coverage, build), `e2e`
(Playwright + axe con servizio Redis reale e verifica login/sessione/WebSocket
con `scripts/check_auth_ws.py`), `openfoam-integration` (OpenFOAM ESI 2406 su
Ubuntu; i test devono passare senza skip e il log dei fallimenti viene
pubblicato come annotazione), `docker` (build compose), `cfmesh-runtime`
(`cartesianMesh` + `checkMesh` nell'immagine worker) e l'audit settimanale
delle dipendenze. I test di integrazione usano `OPENFOAM_BASHRC`: senza quella
variabile sono saltati; in CI lo skip è considerato un errore.

## Sicurezza

* Account locali (scrypt, ruoli `admin`/`user`, condivisione casi, `users.json`
  fail-closed con backup `.corrupt`); sessione in Redis con cookie `ofweb_session`
  HttpOnly, `auth_version` per revocare le sessioni, rate limit per IP +
  username con backoff, CSRF (`Origin`/`Sec-Fetch-Site` + token doppio).
* `API_KEY` per script/CI con confronto a tempo costante; WebSocket autenticata
  con il primo messaggio, mai nella URL.
* Tutti i percorsi passano da `safe_join`; gli id caso sono validati.
* Solver e comandi del terminale sono in whitelist; nessuna shell.
* Valori nei dizionari OpenFOAM tipizzati o in whitelist e riletti con foamlib.
* Upload atomici con limiti di estensione, dimensione e quota; CORS
  configurabile; header di sicurezza; `/docs` chiuso in produzione.
* Il terminale è spento di default e non ha interfaccia nella UI.
* Dettagli e modello di minaccia: [SECURITY.md](../../SECURITY.md) e
  [DEPLOY.md](DEPLOY.md).

## Struttura del progetto

```
backend/   API FastAPI
  app/     main, config, models, constants, errors, security, users, sessions,
           db (SQLite), resources, logging_config, foam_templates/, stl_geometry,
           results_service, case_series, report_pdf
  app/routers/      auth, users, cases, files, geometry, results, terminal,
                    validation, meta, jobs/ (state, locks, reconcile, runs, logs, export, ws)
  tests/   pytest (inclusi test_docs e integration)
worker/    Worker Celery
  tasks.py, run_pipeline.py, mesh_pipeline.py, postprocessing.py, terminal.py,
  case_lock.py, file_locking.py, fsutil.py, mesh_export.py, mesh_validation.py,
  thumbnails.py, constants.py, tests/
frontend/  React + Vite + TypeScript + three.js
  src/api, features, components, stores, hooks, lib, i18n, types, __tests__
  e2e/     Playwright (smoke, a11y)
scripts/   setup.sh, backup.sh, cleanup.sh, real_machine_check.py, demo_data.py,
           gpu_benchmark.py, check_auth_ws.py
docs/      it/, en/, images/, archive/
```

## Limiti noti

* **interFoam**: presente nella whitelist e supportato dal generatore backend
  (`alpha.water`, `transportProperties` bifase, `setFieldsDict`), ma non esiste
  ancora un pannello UI per selezionarlo e per `rho2`, `nu2`,
  `surface_tension`, `initial_alpha` (finding F5 in `ROADMAP.md` §17).
* **Geometria**: il backend accetta `.stl,.obj,.vtk,.vtp`; anteprima,
  riparazione e analisi completa funzionano solo su STL. La UI mostra anche
  STEP tra i formati ma il backend lo rifiuta (finding F3).
* **Condizione `cyclic`**: offerta dalla UI ma rifiutata al salvataggio finché
  non è configurabile `neighbourPatch` (finding F4).
* **cfMesh**: incluso nel pacchetto OpenFOAM ESI v2406
  (`openfoam2406-default`); `worker/Dockerfile` verifica `cartesianMesh -help`
  in build e il job CI `cfmesh-runtime` esegue `cartesianMesh` + `checkMesh` su
  una STL demo nell'immagine finale. L'immagine GPU non lo include.
* **GPU**: percorso sperimentale non misurato su hardware reale e non allineato
  alla base dell'immagine worker.
* **Risultati in memoria**: la cache LRU è configurabile (voci e budget), ma
  volumi enormi richiedono RAM adeguata (`mem_limit` 8 GB per l'API).
* **Worker**: `--concurrency=2`, quindi due casi diversi in parallelo; due job
  sullo stesso caso sono sempre esclusi dal lock. I job MPI condividono gli 8
  CPU del container.
* **Forze**: area e corda predefinite sono 1 m e 1 m², densità 1.225 kg/m³;
  vanno inserite le reference reali del caso (finding F6).
* **Account**: gestiti da Impostazioni → Utenti (solo admin). SSO/LDAP e
  permessi per singolo file non sono supportati; la condivisione dalla UI
  richiede oggi un amministratore (finding F2).
* **Template di progetto**: precompilano solver, boundary condition, mesh e
  parametri di run iniziali; vanno comunque rivisti prima di generare.
* **Errori e lingua**: UI e documentazione sono bilingui IT/EN; i messaggi
  `detail` del backend sono in italiano e il frontend traduce il `code` per i
  codici mappati in `apiErrors.ts` (mancano ~20 codici, finding F7).
* **Verifica reale**: Docker, OpenFOAM, cfMesh, GPU e browser non sono
  disponibili nella VM di sviluppo; le verifiche reali sono in Fase G del 15°
  ciclo (`ROADMAP.md` e archivio).
