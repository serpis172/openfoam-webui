# Architettura

> 🇬🇧 [English version](../en/ARCHITECTURE.md) · [Manuale](README.md) · [API](API.md)

## Panoramica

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
```

Tre servizi persistenti più Redis:

| Servizio | Immagine | Responsabilità |
|---|---|---|
| `api` | python:3.12-slim | REST + WebSocket, generazione dei dizionari (`foam_templates/`), analisi geometria (`geometry_analysis.py`), post-processing dei risultati (`results_service.py`), frontend statico. |
| `worker` | Ubuntu 22.04 + OpenFOAM ESI v2406 | Esegue `blockMesh`, `snappyHexMesh`, `checkMesh`, solver, `foamToVTK`; esporta anteprima mesh (GLB) e miniature; pubblica eventi live. |
| `redis` | redis:7 | Broker/result backend Celery, eventi Pub/Sub, lock per caso, flag di annullamento. |

API e worker condividono il volume `cases` (`/data/cases/<case_id>/`). **Non esiste più un servizio viewer separato**
(il container trame è stato rimosso).

## Vita di un caso

1. **Crea** — `POST /api/cases/` crea `case.json` e un `config.json` di default.
2. **Upload** — STL in `constant/triSurface/`. **Analisi** — `POST /api/geometry/{id}/analyze` (con `repair=true`
   riscrive l'STL, quindi risponde 409 se un job è in corso).
3. **Salva configurazione** — `POST /api/cases/{id}/config` valida l'intero `CaseConfig` (Pydantic), rifiuta se il caso è
   occupato (409), genera ogni dizionario per `config.physics.solver` (e riallinea il `solver` in `case.json`) e rilegge
   ciascuno con foamlib (`assert_parses`).
4. **Mesh / Run** — `POST /api/jobs/mesh|run`: l'API rivalida `config.json` (422 se errato), controlla il lock Redis (409 se
   occupato), accoda il task Celery.
5. **Worker** — acquisisce `lock:case:<id>` (`SET NX EX 120`, rinnovato ogni ≥10 s, rilasciato da uno script Lua
   compare-and-delete), esegue ogni step OpenFOAM in un process group dedicato e, mentre il processo gira, legge in coda il log
   e pubblica eventi `log` / `residuals` / `step` su `case:<id>:events`.
6. **Post** — `foamToVTK`, parsing di `checkMesh`, `mesh_report.json` / `report.json`, miniature.
7. **Osserva** — la WebSocket del browser riceve uno snapshot (residui + code dei log) poi gli eventi live.
8. **Risultati** — `/api/results/{id}/…` legge il volume VTK (una sola voce in cache, senza array di cella dopo la conversione
   cella→punto), calcola slice/clip/streamline/iso su richiesta e restituisce geometria binaria compatta (`OFB1`).

## Scelte progettuali principali

### La generazione dei dizionari è tipizzata, poi verificata
Nessun testo libero arriva a un file OpenFOAM: i numeri sono tipizzati da Pydantic, i nomi devono rispettare una regex o una
whitelist (`FunctionObject.name/patches/fields`, solver, tipi di BC). Dopo la scrittura ogni dizionario è riletto con foamlib;
un errore di sintassi diventa un HTTP 422 con il nome del file. I file dei campi (`0/*`) sono scritti nativamente con foamlib;
`blockMeshDict`/`snappyHexMeshDict` restano template perché foamlib non rappresenta le liste eterogenee `blocks`/`vertices` di
OpenFOAM: la verifica sostituisce l'ideale «niente f-string».

### Lock del caso su Redis (non `fcntl`)
Un lock su file protegge solo processi che condividono il kernel e non vede un job in coda. Il lock Redis è atomico, ha un TTL
breve rinnovato dallo step in corso (un worker morto libera il caso entro 2 minuti) e rilascia solo se il token coincide. L'API
controlla la stessa chiave per rispondere subito 409, per ogni scrittura nel caso: salvataggio configurazione, editor dei
dizionari, upload, cancellazione file, riparazione STL. Solo `ui_state.json` è esente dal controllo, perché OpenFOAM non
lo legge mai e bloccarlo romperebbe soltanto l'autosave del wizard. Il TTL viene rinnovato dentro `run_step` e attorno alle
fasi lunghe senza subprocess (miniature, export GLB, parsing dei log), che altrimenti potevano superare i 120 s con il job
ancora in corso.

### Annullamento cooperativo
`revoke(terminate=True)` uccide il processo del pool Celery *prima* che possa fermare OpenFOAM, lasciando `mpirun` orfano. Il
cancel imposta quindi `cancel:<job>`; `run_step` lo legge ogni 250 ms e invia SIGTERM (poi SIGKILL dopo 5 s) al **process group**.

### Residui iniziali
I grafici mostrano l'*Initial residual* del solver: è il criterio di convergenza. Il *Final residual* dipende dalla tolleranza del
solver lineare e resta piatto (es. 10⁻³ per p) anche quando la soluzione non converge.

### Anteprima mesh senza GPU/display
L'anteprima è scritta in GLB con trimesh a partire da buffer numpy. L'implementazione precedente usava una finestra di rendering VTK,
che richiede un display X anche «off screen» e falliva in silenzio nell'immagine del worker. Le miniature invece renderizzano, quindi il
worker parte sotto `xvfb-run`.

### Risultati lato server
vtk.js non ha un reader per `vtkUnstructuredGrid` (il formato di `internal.vtu`), quindi il browser non può caricare il volume. Il
server calcola la geometria; il client la colora (le colormap si applicano nel browser: cambiare colormap o range è istantaneo e non
richiede richieste).

### Pin di `vtk==9.3.1`
`pyvista==0.43.2` va in crash con `vtk >= 9.4` (`AttributeError: _association_complex_names`); il pin è nei requirements di
`backend/` e `worker/`.

### Persistenza dello stato
Lo stato del wizard vive in uno store Zustand idratato da `ui_state.json` (un file nel caso) e salvato con debounce; `config.json`
resta la rappresentazione per OpenFOAM, con perdita di informazione rispetto alla UI.

## Mappa delle cartelle

```
backend/app/
  main.py                 app factory, CORS, health, router
  models.py               CaseConfig e correlati (tutta la validazione)
  security.py             API key, safe_join, validazione case-id
  foam_templates/         dicts.py (system/constant), fields.py (0/*), solver_info.py
  geometry_analysis.py    metriche/riparazione STL, flusso, suggerimenti dominio
  results_service.py      VTK → slice/clip/streamline/iso, codec OFB1
  routers/                cases, files, jobs (+WebSocket), geometry, results, terminal, validation
worker/
  tasks.py                task Celery, run_step, tailing dei log, parsing checkMesh
  case_lock.py            lock Redis
  mesh_export.py          ispezione mesh + export GLB
  thumbnails.py           miniature dei risultati
frontend/src/
  components/layout/      AppShell, ProjectLayout (3 pannelli)
  components/viewport/    ProjectViewport, ResultsScene, OfbLayers, loader STL/GLTF
  features/               geometry, mesh, physics, boundaryConditions, simulation, results, files, projects
  stores/ hooks/ lib/     wizardStore, resultsStore, viewportStore; hook di persistenza e WebSocket; ofb/colormaps/config mapping
```

## Limiti noti

Vedi i [limiti](README.md#limiti-noti) del manuale e [`ROADMAP.md`](../../ROADMAP.md).
