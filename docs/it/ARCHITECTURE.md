# Architettura

> 🇬🇧 [English version](../en/ARCHITECTURE.md) · [Manuale](README.md) · [Tutorial](TUTORIAL.md) · [API](API.md) · [Deploy](DEPLOY.md) · [Changelog](../../CHANGELOG.md)

## Indice

1. [Panoramica e diagramma di deploy](#panoramica-e-diagramma-di-deploy)
2. [Dipendenze principali](#dipendenze-principali-versioni-reali)
3. [Vita di un caso](#vita-di-un-caso)
4. [Dati sul disco](#dati-sul-disco)
5. [Backend](#backend-api-fastapi)
6. [Worker Celery](#worker-celery-e-pipeline-openfoam)
7. [Sicurezza](#sicurezza)
8. [Scelte progettuali](#scelte-progettuali-principali)
9. [Mappa delle cartelle](#mappa-delle-cartelle)
10. [Test e CI](#test-e-ci)
11. [Limiti noti](#limiti-noti)

## Panoramica e diagramma di deploy

```mermaid
flowchart LR
  B[Browser<br/>React + three.js] -- REST /api --> A[API<br/>FastAPI]
  B -- WebSocket /api/jobs/case/:id/ws --> A
  A -- send_task --> R[(Redis)]
  R -- task --> W[Worker<br/>Celery + OpenFOAM ESI]
  W -- Pub/Sub case:id:events --> R
  R -- eventi --> A
  W <-- file --> V[(volume cases)]
  A <-- file --> V
  A -- PyVista --> V
  A -- SQLite webui.db --> V
```

In produzione un reverse proxy con TLS pubblica solo l'API; worker, Redis e
socket Docker restano sulla rete privata di Compose.

```mermaid
flowchart TB
  U[Utente<br/>browser] -- HTTPS --> P[Reverse proxy TLS<br/>Caddy · nginx · Traefik]
  P -- HTTP :8000 --> A[api<br/>FastAPI + frontend statico]
  subgraph compose[Rete Docker privata]
    A -- REST / WebSocket --> R[(redis<br/>redis:7-alpine)]
    R -- task Celery --> W[worker<br/>Ubuntu 26.04 + OpenFOAM ESI v2406]
    W -- eventi Pub/Sub --> R
    A <-- /data --> V[(volume cases<br/>casi · users.json · webui.db)]
    W <-- /data --> V
    A -. socket Docker .-> D[Docker Engine<br/>Riavvia / Arresta WebUI]
    W --- RV[(volume redis_data<br/>sessioni · code · lock)]
    R --- RV
  end
```

| Pezzo | Dove | Note |
|---|---|---|
| Proxy TLS | host | Termina HTTPS, inoltra `X-Forwarded-For` e WebSocket; `TRUSTED_PROXIES` nel `.env`. |
| `api` | Compose | Porta 8000 solo interna; monta il socket Docker solo per il controllo servizi (`WEBUI_CONTROL_ENABLED`). |
| `worker` | Compose | `--concurrency=2`, beat integrato per la pulizia TTL; `mem_limit 16g`, `cpus: 8`. |
| `redis` | Compose | Coda Celery, Pub/Sub, lock per caso, sessioni, rate limit, indici. |
| Volumi | Docker | `cases` (dati persistenti, backup con `scripts/backup.sh`) e `redis_data` (ricostruibile). |

Tre servizi persistenti più Redis:

| Servizio | Immagine | Responsabilità |
|---|---|---|
| `api` | `python:3.12-slim` (frontend costruito in `node:26-slim`) | REST + WebSocket, generazione dei dizionari (`foam_templates/`), analisi geometria (`stl_geometry.py`), post-processing dei risultati (`results_service.py`), report PDF, frontend statico. |
| `worker` | `ubuntu:26.04` + OpenFOAM ESI v2406 (`openfoam2406-default`) | Esegue `blockMesh`, `snappyHexMesh`, `cfMesh`, `checkMesh`, il solver, `foamToVTK`; esporta l'anteprima mesh (GLB) e le miniature; pubblica eventi live. cfMesh è incluso nel pacchetto `openfoam2406-default`, `worker/Dockerfile` verifica `cartesianMesh -help` in build e il job CI `cfmesh-runtime` esegue `cartesianMesh` + `checkMesh` su una STL demo nell'immagine finale. |
| `redis` | `redis:7-alpine` | Broker e result backend Celery, eventi Pub/Sub, lock per caso, prenotazione della coda, flag di annullamento, sessioni (fallback in memoria se assente), rate limit e indici (`job:case-index`, `case:metadata-index`). |

Il container GPU sperimentale (`docker-compose.gpu.yml`) usa
`nvidia/cuda:13.5.0-devel-ubuntu22.04` con OpenFOAM 2406 e OGL: non è
allineato all'immagine worker principale e non include cfMesh.

API e worker condividono il volume `cases` (`/data/cases/<case_id>/`). Non
esiste un servizio viewer separato. Il frontend viene servito dall'API come
bundle statico (`/app/static`).

## Dipendenze principali (versioni reali)

| Componente | Versione | Dove |
|---|---|---|
| FastAPI | 0.165.1 | `backend/requirements.txt` |
| Uvicorn | 0.55.0 | `backend/requirements.txt` |
| Pydantic | 2.14.4 | `backend/requirements.txt` |
| Celery | `celery[redis]==5.7.0` | `backend/requirements.txt`, `worker/requirements.txt` |
| redis-py | `redis==8.2.0` | `backend/requirements.txt`, `worker/requirements.txt` |
| foamlib | `foamlib==1.10.7` | `backend/requirements.txt` |
| PyVista | `pyvista==0.49.3` | `backend/requirements.txt`, `worker/requirements.txt` |
| VTK | `vtk==9.7.2` | `backend/requirements.txt`, `worker/requirements.txt` |
| trimesh | `trimesh==4.4.9` | analisi/riparazione STL, export GLB |
| numpy | `>=2.5.5,<2.6` | calcolo numerico (allineato tra backend e worker) |
| OpenFOAM ESI | v2406 (`openfoam2406-default`) | `worker/Dockerfile`, integrazione CI |

`pyvista==0.49.3` e `vtk==9.7.2` vanno aggiornati insieme: l'API di PyVista
dipende dalla versione di VTK. FastAPI `0.165.1`, Celery `5.7.0`, redis `8.2.0`,
foamlib `1.10.7` sono fissati nei requirements. Le immagini Docker installano da
`backend/requirements.lock` e `worker/requirements.lock`; backend e worker
condividono le stesse versioni di `numpy`, `trimesh`, `celery[redis]`, `redis`,
`pyvista` e `vtk` (test di parità in `worker/tests/test_parity.py`).

## Vita di un caso

1. **Crea** — `POST /api/cases/` crea `case.json` e un `config.json` di default.
   Il proprietario è l'utente autenticato (o nessuno in modalità aperta).
   Con `template` il backend applica il preset (solver, boundary condition,
   mesh, run) da `foam_templates/templates.py`.
2. **Upload** — STL in `constant/triSurface/`; la scrittura è atomica e sotto
   lock del caso. **Analisi** — `POST /api/geometry/{id}/analyze` (con
   `repair=true` riscrive l'STL e quindi richiede il lock, **409** se un job è
   in corso).
3. **Salva configurazione** — `POST /api/cases/{id}/config` valida l'intero
   `CaseConfig` (Pydantic), rifiuta se il caso è occupato (**409**), genera
   ogni dizionario per `config.physics.solver` e rilegge ciascuno con foamlib.
4. **Mesh / Run** — `POST /api/jobs/mesh|run`: l'API rivalida `config.json`
   (**422**), prenota il caso in coda, controlla il lock Redis (**409**) e
   accoda il task Celery. La sequenza completa è nel diagramma sotto.
5. **Worker** — acquisisce `lock:case:<id>` (`SET NX EX 120`, rinnovato durante
   gli step, rilasciato da uno script Lua compare-and-delete), esegue ogni step
   OpenFOAM in un process group dedicato e pubblica eventi `log` / `residuals`
   / `step` su `case:<id>:events`.
6. **Post** — `foamToVTK`, parsing di `checkMesh`, `mesh_report.json` /
   `report.json`, archivio run (`postProcessing/runs/<job_id>.json`), miniature.
7. **Osserva** — la WebSocket del browser riceve uno snapshot (residui + code
   dei log) e poi gli eventi live; se la WebSocket cade, la UI torna al polling.
8. **Risultati** — `/api/results/{id}/…` legge il volume VTK da una cache LRU
   (voci `RESULTS_CACHE_MAX_ENTRIES`, budget `RESULTS_CACHE_BUDGET_MB`), calcola
   slice/clip/streamline/isosuperficie su richiesta e restituisce geometria
   binaria compatta (`OFB1`).

```mermaid
sequenceDiagram
  autonumber
  participant UI as Browser
  participant API as API FastAPI
  participant R as Redis
  participant W as Worker Celery
  participant FS as Volume cases
  UI->>API: POST /api/jobs/run {case_id}
  API->>R: prenota coda (queued_case_reservation)
  API->>API: rivalida config.json (422) e lock (409)
  API->>R: send_task + record_run in case.json
  API-->>UI: {job_id, case_id}
  UI->>API: WebSocket /api/jobs/case/{id}/ws
  API-->>UI: snapshot (residui + code log)
  R->>W: task tasks.run_openfoam_case
  W->>R: lock:case:<id> (SET NX EX 120)
  loop step OpenFOAM
    W->>FS: esegue solver/mesh in process group
    W->>R: eventi log / residuals / step
    R-->>API: Pub/Sub case:<id>:events
    API-->>UI: eventi live (ping/pong ogni 20 s)
  end
  W->>FS: foamToVTK, report.json, archivio run, miniature
  W->>FS: record_run_outcome (stato terminale in case.json)
  W->>R: rilascia lock:case:<id>
  UI->>API: GET /api/results/{id}/...
  API-->>UI: geometria OFB1 + campi
```

## Dati sul disco

Tutto sotto `DATA_ROOT` (default `/data`, volume Docker `cases`):

| Percorso | Contenuto |
|---|---|
| `cases/<case_id>/case.json` | Fonte di verità dei metadati del caso: nome, descrizione, proprietario (`owner`), utenti condivisi (`shared_with`), solver, stato e storico run (esito terminale), `updated_at`. |
| `cases/<case_id>/config.json` | Configurazione validata (`CaseConfig`: physics, mesh, boundaries, function_objects, run). |
| `cases/<case_id>/ui_state.json` | Stato del wizard salvato dal frontend (con campo `version` per le migrazioni); esente dal lock job perché OpenFOAM non lo legge. |
| `cases/<case_id>/system/`, `constant/`, `0/` | Dizionari OpenFOAM generati (e modificabili dall'editor File). |
| `cases/<case_id>/constant/triSurface/` | Geometria STL; gli originali riparati restano in `.original/`. |
| `cases/<case_id>/postProcessing/` | `mesh_report.json`, `report.json`, `residuals.json`, `mesh_preview.glb`, miniature `thumb_*.png`, archivio `runs/<job_id>.json`. |
| `cases/<case_id>/VTK/`, `processor*/` | Output VTK e partizioni MPI (esclusi dallo ZIP e dalla lista file). |
| `users.json` | Account locali (`username`, ruolo, `disabled`, `auth_version`, hash scrypt, date). Backup `.corrupt` in caso di JSON illeggibile. |
| `webui.db` | Indice SQLite (`cases`, `runs`, `job_index`) creato se `DATABASE_ENABLED=true`; `DATABASE_PATH` può cambiarlo. |
| `postProcessing` / `reports` | File di lavoro di run e report. |

Il cleanup TTL rimuove le directory caso più vecchie di `CASE_TTL_DAYS` (la
pulizia periodica gira nel worker; `POST /api/cases/cleanup` accoda
lo stesso task per l'admin). Le quote sono per caso (`MAX_CASE_STORAGE_MB`) e totali
(`MAX_TOTAL_STORAGE_MB`, 0 = illimitato).

## Backend (API FastAPI)

| Modulo | Responsabilità |
|---|---|
| `main.py` | App factory, CORS, header di sicurezza, healthcheck, gestione errori, mount del frontend statico. |
| `config.py` | `Settings` da variabili d'ambiente (`DATA_ROOT`, limiti, sicurezza, `LOG_FORMAT`, `DATABASE_ENABLED`, …). |
| `models.py` | `CaseConfig` e modelli Pydantic con validazione rigorosa (whitelist solver, geometria, mesh, boundary, function object). |
| `constants.py` | Whitelist condivise con il worker (`ALLOWED_SOLVERS`, comandi terminale). |
| `errors.py` | `ApiError` e codici stabili `{detail, message, code, params}`. |
| `security.py` | `require_auth`, ruoli, accesso ai casi (`owner`/`shared_with`/admin), `safe_join`, confronto a tempo costante. |
| `users.py`, `sessions.py` | Utenti locali scrypt, `auth_version`, sessioni Redis con fallback in memoria, rate limit login IP+username con backoff, cookie `ofweb_session`. |
| `db.py` | Indice SQLite (`cases`, `runs`, `job_index`), scrittura duale best-effort, import idempotente, fallback su filesystem. |
| `logging_config.py` | Formatter testuale o JSON (`LOG_FORMAT=json`) con `request_id` da `ContextVar` e header `X-Request-ID`. |
| `job_progress.py`, `residuals.py` | Stima del progresso per tipo di job e parsing dei residui iniziali dai log OpenFOAM. |
| `resources.py` | Monitoraggio CPU (core/package), RAM, GPU NVIDIA/AMD, disco; sensori hwmon/thermal zone e potenza RAPL con chiavi `t:` (temperatura) e `p:` (potenza). |
| `foam_templates/` | `dicts.py` (system/constant), `fields.py` (`0/*`), `solver_info.py`, `templates.py` (preset di progetto): generazione e validazione dei dizionari. |
| `stl_geometry.py` | Metriche STL, tenuta stagna, riparazione, Reynolds, suggerimenti dominio e seed. |
| `results_service.py` | Lettura VTK con PyVista, cache LRU, slice/clip/streamline/isosuperficie, codec `OFB1`. |
| `case_series.py`, `report_pdf.py` | Serie forze/residui dai log, report PDF. |
| `routers/` | `auth`, `users`, `cases`, `files`, `geometry`, `results`, `terminal`, `validation`, `meta`, `system` (Riavvia/Arresta via Docker Engine API su socket unix, solo admin), più il pacchetto `routers/jobs/` (`state.py`, `locks.py`, `reconcile.py`, `runs.py`, `logs.py`, `export.py`, `ws.py`). |

## Worker Celery e pipeline OpenFOAM

| Modulo | Responsabilità |
|---|---|
| `tasks.py` | Entry point Celery, configurazione, `run_step` (process group, timeout, cancel, stream log/residui), task job (`run`, `mesh`, `cleanup_old_cases`), `record_run_outcome`. |
| `run_pipeline.py` | Run completa: check input, mesh, decompose, solver, reconstruct, post. |
| `mesh_pipeline.py` | Solo meshing: `cartesianMesh`/`blockMesh`/`snappyHexMesh`, `checkMesh`, `foamToVTK`, anteprima GLB. |
| `postprocessing.py` | Parsing log/`checkMesh`/residui, archivio run. |
| `terminal.py` | Comando whitelisted come job. |
| `case_lock.py`, `file_locking.py`, `fsutil.py` | Lock Redis `lock:case:<id>`, lock su file, scritture atomiche (`write_text_atomic`). |
| `mesh_export.py`, `mesh_validation.py`, `thumbnails.py` | Export GLB leggero, validazione qualità mesh, miniature PNG. |
| `constants.py` | Copia worker delle costanti condivise (test di parità AST con `backend/app/constants.py`). |

### Stati di un job

`POST /api/jobs/mesh|run` → prenotazione coda (`queued_case_reservation`) →
task Celery → lock Redis `lock:case:<id>` → step OpenFOAM → eventi Redis →
WebSocket. Lo stato finale viene scritto in `case.json` da
`record_run_outcome`, così lo storico sopravvive alla scadenza del result
backend Celery.

```mermaid
stateDiagram-v2
  [*] --> queued: POST /api/jobs/mesh|run
  queued --> preparing: worker preleva il task
  preparing --> meshing: blockMesh / snappyHexMesh / cartesianMesh
  preparing --> running: caso senza step di mesh
  meshing --> running: run completa
  meshing --> postprocessing: job solo mesh
  running --> postprocessing: solvers + reconstructPar
  postprocessing --> completed
  queued --> cancelled: POST /cancel
  preparing --> cancelled
  meshing --> cancelled
  running --> cancelled
  running --> failed: errore o timeout
  meshing --> failed
  postprocessing --> failed
  completed --> [*]
  failed --> [*]
  cancelled --> [*]
```

Lo stato live è letto da Redis/Celery e mappato dal backend (`queued`,
`preparing`, `meshing`, `running`, `postprocessing`, `completed`, `failed`,
`cancelled`); lo stato terminale è persistito in `case.json`. In coda il
dettaglio job riporta `worker_online` (ping Celery con timeout 1,0 s) e la coda
`log_tail` dello step corrente.

### Configurazione Celery

Backend e worker condividono la stessa configurazione: `task_acks_late=True`,
`worker_prefetch_multiplier=1`, `task_track_started=True`, soft time limit
`JOB_TIMEOUT_SECONDS`, hard time limit +600 s, `result_expires=7 giorni`,
serializzazione JSON, e `beat_schedule` con `cleanup-old-cases` nel worker. Il
worker gira con `--concurrency=2` e `-B` (beat integrato): due casi diversi in
parallelo, due job sullo stesso caso sempre esclusi dal lock.

### Sicurezza dei comandi OpenFOAM

Ogni step lancia un eseguibile in un process group dedicato, senza shell, con
`argv` fisso e variabili d'ambiente costruite dal worker. Lo script di wrapper
azzera i parametri posizionali prima di `source` di `etc/bashrc` (evita il
`SIGSEGV` da ricorsione di `config.sh/setup`). `revoke(terminate=True)` non
viene usato: il cancel imposta `cancel:<job>`, `run_step` lo legge ogni 250 ms
e invia SIGTERM (poi SIGKILL dopo 5 s) all'intero process group.

## Sicurezza

| Area | Meccanismo |
|---|---|
| Autenticazione | Account locali in `DATA_ROOT/users.json` con hash scrypt, ruoli `admin` e `user`; `AUTH_USERNAME`/`AUTH_PASSWORD` (o `AUTH_PASSWORD_HASH`) come admin di bootstrap. `API_KEY` per script e CI (`X-API-Key` o primo messaggio WebSocket); mai nel bundle JS. |
| Sessioni | Cookie `ofweb_session` HttpOnly, `SameSite=Lax`, `Secure` con `SESSION_COOKIE_SECURE=true`; sessione in Redis con TTL `SESSION_TTL_HOURS`. `GET /api/auth/mode` riporta `store` = `redis` o `memory` (fallback in memoria). Ogni utente ha `auth_version`: cambio password, cambio ruolo o disattivazione revocano tutte le sue sessioni. Logout cancella la sessione. |
| Autorizzazione | `security.require_auth` autentica ogni richiesta; `check_case_access` / `require_case_owner` filtrano per proprietario, `shared_with` e ruolo. Admin vedono tutto; i casi senza proprietario sono in sola lettura per gli utenti. La directory utenti per la condivisione (`GET /api/users/directory`) espone solo nome e ruolo degli utenti attivi. |
| Controllo servizi | `POST /api/system/restart|stop` è solo per amministratori e usa il socket Docker montato da Compose (`WEBUI_CONTROL_ENABLED`, ordine worker → Redis → API). Il socket equivale a privilegi di root sull'host: disattivalo se non serve. |
| CSRF | `CSRF_ENABLED=true`: `Origin`/`Sec-Fetch-Site` coerenti con l'host oppure token doppio (`ofweb_csrf` + `X-CSRF-Token`). |
| Rate limit | Login per IP + username con backoff e `Retry-After`; `TRUSTED_PROXIES` decide se usare `X-Forwarded-For`. Avvii di job per caso limitati da `JOB_RATE_LIMIT_PER_MINUTE`. |
| Produzione | `APP_ENV=production` richiede `API_KEY`, una credenziale utente e `CORS_ORIGINS` senza `*`; chiude `/docs` e `/openapi.json`; aggiunge HSTS. Header di sicurezza su tutte le risposte (nosniff, X-Frame-Options, Referrer-Policy, CSP), `Cache-Control: no-store` su `index.html` e `immutable` su `/assets/*`. Avviso all'avvio se `SESSION_COOKIE_SECURE` non è attivo. |
| File | Ogni percorso passa da `safe_join` (niente `..`, niente symlink fuori dal caso), id caso validati; upload atomici con limiti di estensione, dimensione (`MAX_UPLOAD_MB`) e quota (`MAX_CASE_STORAGE_MB`, `MAX_TOTAL_STORAGE_MB`); `POST /upload` e editor bloccati mentre un job gira, tranne `ui_state.json`. |
| Dizionari e comandi | Valori tipizzati o in whitelist lato API e worker; nessun testo libero in `argv` o nei dizionari; terminale spento di default e con whitelist fissa. |
| Errori | `errors.py` converte ogni errore in `{detail, message, code, params}`: il client traduce `code`, il log del server tiene il dettaglio. |

## Scelte progettuali principali

### Dizionari tipizzati, poi verificati

Nessun testo libero arriva a un file OpenFOAM: i numeri sono tipizzati da
Pydantic, i nomi devono rispettare una regex o una whitelist. Dopo la scrittura
ogni dizionario è riletto con foamlib; un errore di sintassi diventa **422** con
il nome del file. `blockMeshDict` e `snappyHexMeshDict` restano template perché
foamlib non rappresenta le liste eterogenee `blocks`/`vertices`: la verifica con
foamlib sostituisce l'ideale «niente f-string».

### Lock del caso su Redis e coda

Un lock su file protegge solo processi che condividono il kernel. Il lock Redis
è atomico, ha TTL breve rinnovato dagli step e viene rilasciato solo se il
token coincide. In più `queued_case_reservation` prenota il caso mentre il job
è in coda, così due richieste consecutive non superano entrambe il controllo
**409**. `case.json` ha inoltre un lock su file (`fsutil.case_json_lock`) per
serializzare le read-modify-write concorrenti tra API e worker.

### Annullamento cooperativo

`revoke(terminate=True)` ucciderebbe il processo del pool Celery lasciando
`mpirun` orfano. Il cancel imposta `cancel:<job>`; `run_step` lo legge ogni
250 ms e invia SIGTERM (poi SIGKILL dopo 5 s) all'intero **process group**.

### Residui iniziali

I grafici mostrano l'*Initial residual* del solver: è il criterio di
convergenza. Il *Final residual* dipende dalla tolleranza del solver lineare e
resta piatto anche quando la soluzione non converge.

### Anteprima mesh senza GPU/display

L'anteprima è scritta in GLB con trimesh a partire da buffer numpy. Le
miniature renderizzano con VTK e richiedono un display X, perciò il worker parte
sotto `xvfb-run`.

### Risultati lato server

vtk.js non ha un reader per `vtkUnstructuredGrid` (`internal.vtu`), quindi il
browser non può caricare il volume. Il server calcola la geometria e la cache
LRU ne limita la memoria; il client colora (le colormap si applicano nel
browser: cambiare colormap o range è istantaneo).

### Pulizia e quote

La pulizia TTL periodica gira nel **beat del worker** (`celery worker -B`, task
`tasks.cleanup_old_cases`, intervallo `CASE_CLEANUP_INTERVAL_SECONDS`, default
3600; 0 la disattiva): elimina i casi non aggiornati oltre `CASE_TTL_DAYS`
saltando quelli con `lock:case:<id>` attivo e non cancella nulla se Redis non
risponde. L'API all'avvio fa solo riconciliazione dello storico e import
idempotente nel DB; `POST /api/cases/cleanup` accoda lo stesso task del worker
per l'esecuzione manuale dell'admin. Le quote di archiviazione rispondono **507**; le risorse in cache
(mesh, utenti, client Redis) hanno limiti o invalidazione. `/api/health`
verifica anche che il volume `DATA_ROOT` sia scrivibile (`disk.writable`, con
scrittura di prova) e segnala `disk.low_space` sotto `MIN_FREE_MB`; `status`
diventa `degraded` se il volume non è scrivibile.

### Database relazionale — ADR (Fase B, 19/12/2026)

**Decisione:** SQLite in `DATA_ROOT/webui.db` (tabelle `cases`, `runs`,
`job_index`) per metadati dei casi, storico run indicizzato e indice job→caso.
PostgreSQL solo se servirà il multi-istanza; Redis resta per coda Celery,
lock, sessioni, rate limit e Pub/Sub. I `case.json` restano la fonte di
verità: la scrittura è duale (file + DB best-effort) e ogni lettura ha
fallback su filesystem se il DB manca o fallisce.

**Costi:** un file in più nel volume (backup incluso via `scripts/backup.sh`),
schema creato con `CREATE TABLE IF NOT EXISTS` all'avvio, import idempotente
da `case.json`; nessun ORM e nessun servizio nuovo. `DATABASE_ENABLED=false`
disattiva il DB e riporta al comportamento precedente.

**Rollback:** impostare `DATABASE_ENABLED=false` (o cancellare
`DATA_ROOT/webui.db`) e riavviare; i `case.json` contengono già tutti i dati.
La lista casi usa il DB quando disponibile (`db.list_cases` rilegge solo i
`case.json` il cui stat è cambiato) e altrimenti l'indice Redis/cache.

### Osservabilità e log strutturati

`LOG_FORMAT=json` (default `text`) produce una riga JSON per log con `ts`,
`level`, `logger`, `message`, `request_id` e campi extra (`case_id`, `job_id`,
`step` nel worker). Il middleware HTTP genera `request_id` (o riusa
`X-Request-ID`), lo rimette nell'header della risposta e lo lega ai log della
richiesta; l'access log riporta metodo, percorso, stato e durata. Nessun
segreto viene loggato: header e corpi non sono inclusi.

### Heartbeat WebSocket

`case_ws` invia `{"type":"ping"}` ogni 20 s e chiude con **4408** se non arriva
attività (pong o altri messaggi) entro 60 s; il client risponde
`{"type":"pong"}` e si riconnette con backoff esponenziale. La decisione è
nella classe `Heartbeat` (testabile con orologio finto).

### Persistenza dello stato

Lo stato del wizard vive in uno store Zustand idratato da `ui_state.json` e
salvato con debounce; `config.json` resta la rappresentazione per OpenFOAM.
Errori di caricamento e 404 sono distinti; lo schema ha un campo `version` per
le migrazioni. I metadati relazionali stanno in `/data/webui.db`: lo crea
l'API all'avvio con `CREATE TABLE IF NOT EXISTS` e lo riempie con import
idempotente dai `case.json`; il DB è un indice, non la fonte di verità.

## Mappa delle cartelle

```
backend/app/
  main.py                 app factory, CORS, header di sicurezza, health, error handler
  config.py               impostazioni da ambiente
  models.py               CaseConfig e correlati (validazione)
  constants.py            whitelist condivise (solver, comandi)
  errors.py               codici errore stabili {detail, message, code, params}
  security.py             autenticazione, ruoli, accesso ai casi, safe_join
  users.py, sessions.py   utenti locali (scrypt, auth_version), sessioni Redis, rate limit
  db.py                   indice SQLite (cases, runs, job_index) con fallback su file
  resources.py            monitoraggio CPU (core/package), RAM, GPU, disco (sensori t:/p:)
  job_progress.py, residuals.py   progresso job, parsing residui iniziali
  logging_config.py       formatter JSON opzionale e request_id (ContextVar)
  foam_templates/         dicts.py (system/constant), fields.py (0/*), solver_info.py, templates.py
  stl_geometry.py         metriche/riparazione STL, flusso, suggerimenti dominio
  results_service.py      VTK → slice/clip/streamline/iso, codec OFB1, cache LRU
  case_series.py, report_pdf.py   serie forze/residui, report PDF
  routers/                auth, users, cases, files, geometry, results, terminal, validation, meta, system
  routers/jobs/           state.py (Redis/storico), locks.py, reconcile.py, runs.py,
                          logs.py, export.py, ws.py (WebSocket + heartbeat)
worker/
  tasks.py                entry point Celery, run_step, orchestrazione job
  run_pipeline.py         run completa (mesh, solver, post)
  mesh_pipeline.py        pipeline di solo meshing
  postprocessing.py       parsing log/checkMesh/residui, archivio run
  terminal.py             comando whitelisted come job
  case_lock.py            lock Redis
  mesh_export.py          ispezione mesh ed export GLB
  mesh_validation.py      validazione qualità mesh
  file_locking.py, fsutil.py   lock su file e utilità filesystem
  thumbnails.py           miniature dei risultati
frontend/src/
  components/layout/      AppShell, ProjectLayout (3 pannelli), Topbar, ShareDialog, CommandPalette
  components/viewport/    ProjectViewport, ResultsScene, OfbLayers, loader STL/GLTF
  components/panels/      LogViewer, SystemStatusCard, ResourceMonitorCard, ...
  features/               geometry, mesh, physics, boundaryConditions, simulation, results, files, projects, settings
  stores/ hooks/ lib/     wizardStore, resultsStore, viewportStore; persistenza, WebSocket; ofb/colormap/config mapping, solvers, apiErrors
  i18n/                   helper di traduzione; dizionari EN in en/{common,dashboard,project,mesh,simulation,results,settings}.ts
  features/mesh/          MeshSettingsForm composto da MeshTypeSection, RefinementSection, MeshDomainSection
scripts/
  setup.sh, backup.sh, cleanup.sh, real_machine_check.py, demo_data.py, gpu_benchmark.py, check_auth_ws.py
docs/
  it/, en/, images/, archive/
```

## Test e CI

Suite locali: `backend/tests` (pytest, ~420 test, inclusi `test_docs.py`,
`test_error_codes.py` e i test di integrazione in `backend/tests/integration`),
`worker/tests` (pytest sotto `xvfb-run`), `frontend/src/__tests__` (Vitest +
Testing Library) e `frontend/e2e` (Playwright: smoke e a11y con axe).

`.github/workflows/ci.yml` esegue: `lint` (`ruff check`, `ruff format --check`,
`mypy` sui moduli core), `backend` (pytest),
`worker` (pytest sotto `xvfb-run`), `frontend` (Node 22 e 24: typecheck,
eslint, vitest, coverage, build), `openfoam-integration` (OpenFOAM ESI 2406
su runner Ubuntu; i test devono passare senza skip e il log del fallimento
viene pubblicato come annotazione), `e2e` (Playwright + axe con servizio Redis
reale, più verifica di login, sessione e WebSocket con
`scripts/check_auth_ws.py`), `docker` (build compose), `cfmesh-runtime`
(`cartesianMesh` + `checkMesh` nell'immagine worker) e l'audit settimanale
delle dipendenze.

## Limiti noti

Vedi i [limiti](README.md#limiti-noti) del manuale, [`ROADMAP.md`](../../ROADMAP.md)
(stato dei cicli e lavori aperti) e le voci di verifica reale della Fase G del
15° ciclo ([archivio](../archive/ROADMAP-cycles-15.md)). I finding F1–F7 del
17° ciclo sono chiusi nelle Fasi A–E; resta aperta la verifica reale su
macchina con Docker/OpenFOAM/GPU (D4).
