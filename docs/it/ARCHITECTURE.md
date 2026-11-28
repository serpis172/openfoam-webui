# Architettura

*[🇬🇧 Read in English](../en/ARCHITECTURE.md)*

Quattro servizi Docker e un volume dati condiviso. Nessun reverse proxy:
frontend React e API sono serviti dallo stesso processo FastAPI sulla
porta 8000; il viewer 3D è un servizio separato su `VIZ_PORT`.

```
                    ┌──────────────────────────────┐
   browser ───────▶ │ api (FastAPI, :8000)         │
                    │  /api/*  +  frontend         │◀── frontend/dist
                    └───────────┬──────────────────┘
                                │ celery send_task()
                                ▼
                    ┌──────────────────────────────┐
                    │ redis                        │  broker + backend
                    │  (password richiesta)        │  + flag cancel
                    └───────────┬──────────────────┘
                                ▼
                    ┌──────────────────────────────┐
                    │ worker (Celery, conc=1)      │  blockMesh /
                    │ OpenFOAM 2406 nell'immagine  │  snappyHexMesh /
                    └───────────┬──────────────────┘  solver / foamToVTK
                                ▼
                    ┌──────────────────────────────┐
   browser ───────▶ │ viz (trame + PyVista)        │  legge i casi in RO
                    └──────────────────────────────┘

        volume condiviso "cases" → /data/cases/{case_id}/
        (api e worker read-write · viz read-only)
```

## Ciclo di vita di un caso

1. **Creazione** — `POST /api/cases/` scrive `case.json` e un
   `config.json` completo di default (fisica + inlet/outlet/walls). L'ID
   è un UUID esadecimale generato dal server.
2. **Upload geometria** — `POST /api/files/{case_id}/upload/{path}`
   scrive in `constant/triSurface/` a chunk da 1 MB, controllando il
   limite durante lo streaming. Il nome del file senza estensione
   diventa il nome del patch creato da `snappyHexMesh`.
3. **Configurazione** — la UI invia lo stato del wizard a
   `POST /api/cases/{case_id}/config`. L'API valida con i modelli
   Pydantic in `models.py` e scrive tutti i dizionari OpenFOAM. Il
   `controlDict` generato usa `config.physics.solver` come application:
   il metadato non può divergere dalla fisica. La validazione delle
   boundary è bidirezionale: ogni BC deve riferirsi a un patch esistente
   **e** ogni patch della mesh deve avere una BC.
4. **Mesh** — `POST /api/jobs/mesh` valida `config.json`, accoda
   `tasks.generate_mesh_only` e restituisce il job ID Celery. Il worker
   controlla i file necessari, prende un lock per caso, esegue
   `blockMesh` (e `snappyHexMesh -overwrite` se selezionato), poi
   `checkMesh`, e scrive `postProcessing/mesh_report.json`. Le mesh non
   valide (0 celle, celle invertite, skewness/non-ortogonalità estreme)
   si fermano prima di `foamToVTK` e prima del solver.
5. **Run** — `POST /api/jobs/run` rivalida la configurazione e accoda
   `tasks.run_openfoam_case`: mesh → `decomposePar` (se
   `processors > 1`) → solver (`mpirun -np N … -parallel` o seriale) →
   `reconstructPar` → `foamToVTK`. Ogni passo scrive `log.<step>`.
6. **Annullamento** — `POST /api/jobs/{job_id}/cancel` imposta
   `cancel:{job_id}` su Redis e revoca il task se è ancora in coda. Il
   worker controlla il flag ogni secondo e termina l'intero process group
   (sottoprocesso OpenFOAM e figli MPI), non un singolo PID. Il worker
   Celery non viene terminato, così può fare pulizia.
7. **Monitoraggio** — la UI usa polling TanStack Query: lista run ogni
   3–8 s, residui/log ogni 2–3 s. `GET /api/jobs/case/{id}/stream` è un
   endpoint SSE disponibile per client API, ma la UI attuale non lo usa:
   2 s di latenza sono irrilevanti per job che durano minuti o ore.
8. **Risultati** — `viz` monta lo stesso volume casi in sola lettura,
   carica i VTK prodotti da `foamToVTK`, segue i nuovi timestep con un
   poll di 3 s ed è incorporato via iframe nella pagina Risultati.

## Stato del frontend

La configurazione sul server è la fonte di verità. All'apertura di un
progetto `ProjectLayout` chiama `GET /api/cases/{id}` e idrata lo store
del wizard una volta per progetto (mesh, fisica, boundary condition e
STL selezionato). I refetch causati dagli upload non sovrascrivono le
modifiche in corso. Prima di questa correzione il wizard partiva sempre
dai default e il primo salvataggio sostituiva la configurazione salvata
con una vuota.

`buildCaseConfig` e `configToWizard` in
`frontend/src/lib/configMapping.ts` sono le due direzioni del mapping,
coperte dai test Vitest.

Il **solver** è derivato dalle scelte fisiche
(`steady/transient` × `incomprimibile/comprimibile/scambio termico`):
pannello e configurazione salvata non possono più divergere.

`VITE_API_KEY` viene iniettata a build-time da `setup.sh` / `make
frontend`, perché il lucchetto API è un header HTTP che un bundle
statico può conoscere solo alla compilazione.

## Dati su disco

```
/data/cases/{case_id}/
├── case.json             metadati, ultimo job, storico run (max 50)
├── config.json           configurazione validata (fonte di verità)
├── 0/                    campi iniziali (U, p, T, k, omega/epsilon, nut…)
├── constant/             transport/thermo/turbolenza, g, polyMesh, triSurface
├── system/               controlDict, fvSchemes, fvSolution, mesher
├── log.<step>            stdout/stderr di ogni passo
├── postProcessing/       mesh_report.json, residuals.json, report.json,
│                         mesh_preview.glb
└── VTK/                  risultati per il viewer
```

`postProcessing/mesh_preview.glb` è un singolo glTF binario, servito
dalla files API e renderizzato con three.js.

## Perché servizi separati

- **api** resta reattiva in millisecondi mentre un solver gira per ore:
  il lavoro pesante non avviene mai nel processo delle richieste.
- **worker** ha CPU/RAM dedicate (`mem_limit`, `cpus`) ed esegue un job
  OpenFOAM alla volta.
- **viz** mantiene stato di rendering/sessione che non appartiene
  all'API stateless, e un crash del viewer non può bloccare meshing o
  polling.
- **redis** è sia broker/backend Celery sia deposito del flag di
  cancellazione.

## Livelli di validazione

| Livello | Cosa protegge |
|---|---|
| Browser | feedback immediato, coerenza solver/BC, STL obbligatorio per snappyHexMesh |
| Pydantic (`models.py`) | solver e tipi patch ammessi, dominio sensato, copertura BC↔patch, injection nei dizionari |
| API job (`jobs.py`) | rivalida `config.json` modificato a mano prima di accodare |
| Worker (`tasks.py`) | ultima linea prima che `solver` diventi `argv[0]`; allowlist, pre-check file, quality gate |
| Validazione mesh | rifiuta mesh inutilizzabili prima che il solver ci perda ore |

## Autenticazione e aggiornamenti live

- **Sessioni** (`backend/app/sessions.py`, `routers/auth.py`): la password
  si configura con `AUTH_PASSWORD` / `AUTH_PASSWORD_HASH` ed è verificata
  con `hashlib.scrypt`. Il login crea un token casuale in Redis con TTL e
  lo restituisce come cookie `HttpOnly` + `SameSite=Lax`.
  `security.require_auth` accetta quel cookie oppure una `X-API-Key`
  valida, così script e CI continuano a funzionare. Il logout cancella la
  chiave in Redis: la sessione è revocata lato server, non solo
  dimenticata dal browser. I tentativi falliti sono limitati per IP. Se
  Redis non è raggiungibile le sessioni usano un dizionario in memoria
  (solo con un processo uvicorn).
- **WebSocket** (`routers/live.py`): `WS /api/live/case/{id}` si
  autentica con lo stesso cookie nell'handshake (il browser non può
  impostare header custom su un WebSocket) e poi spinge, una volta al
  secondo, solo le code di log cambiate e i residui più recenti. L'elenco
  dei file VTK e tutto il resto restano sull'API HTTP, protetta dalla
  dependency normale. Il frontend tiene il polling HTTP come fallback
  finché il socket non è connesso.
- **Viewer nativo**: `ResultsPage` carica vtk.js on demand e disegna i
  file `.vtp` di bordo (e i `.vtk` legacy) prodotti da `foamToVTK
  -ascii`. I volumi (`.vtu`/`.vtm`) non sono supportati da vtk.js 38 e
  restano sul viewer Trame.
- **Backend di meshing**: `blockMesh`, `snappyHexMesh` e `cfMesh`
  (`cartesianMesh` da `system/meshDict`). Il worker prende un lock Redis
  `SET NX` per caso attorno a meshing + solve + post, sopra al lock
  `fcntl`: due worker non possono ripulire lo stesso caso insieme.

## Limiti noti

- Un solo account e nessun ruolo: le sessioni autenticano l'unico utente
  configurato. Per un vero multiutente serve un reverse proxy.

- Autenticazione a chiave singola per deploy locale; la chiave è
  leggibile nel bundle del frontend (vedi Sicurezza nel README).
- Un solo processo viewer trame condiviso: due tab vedono lo stesso
  stato.
- Concorrenza worker fissa a un job; più job in parallelo richiederebbero
  una ripartizione di CPU/RAM per job.
- Nessun database: i metadati dei casi vivono in `case.json`.
