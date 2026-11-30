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
                    └───────────┬──────────────────┘  + sessioni
                                ▼
                    ┌──────────────────────────────┐
                    │ worker (Celery --pool=solo)  │  blockMesh /
                    │ OpenFOAM 2406 nell'immagine  │  snappyHexMesh /
                    └───────────┬──────────────────┘  cartesianMesh / solver
                                ▼                    / foamToVTK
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
2. **Upload geometria** — `POST /api/files/{id}/upload/{path}` scrive in
   `constant/triSurface/` a chunk da 1 MB, controllando il limite durante
   lo streaming e l'allow-list delle estensioni. Lo stem del file diventa
   il nome della patch creata da `snappyHexMesh`/cfMesh.
3. **Configurazione** — la UI invia lo stato del wizard a
   `POST /api/cases/{id}/config`. Pydantic valida, poi
   `templates_generator.generate_case_files` scrive tutti i dizionari. Il
   `controlDict` generato usa `config.physics.solver` come application: il
   metadato non può divergere dalla fisica. La validazione delle boundary
   è bidirezionale: ogni BC deve riferirsi a un patch esistente **e** ogni
   patch della mesh deve avere una BC.
4. **Dominio (opzionale)** — `POST /api/cases/{id}/domain-suggestion`
   legge il bounding box dell'STL e restituisce un box costruito da
   lunghezze di riferimento più il rapporto di blocco; la UI lo applica al
   form.
5. **Mesh** — `POST /api/jobs/mesh` valida `config.json`, accoda
   `tasks.generate_mesh_only`. Il worker controlla i file necessari,
   prende un lock per caso, esegue il mesher, `changeDictionary` (solo
   cfMesh esterno), `checkMesh`, scrive
   `postProcessing/mesh_report.json` ed esporta l'anteprima. Le mesh non
   valide si fermano prima di `foamToVTK` e prima del solver.
6. **Run** — `POST /api/jobs/run` rivalida la configurazione e accoda
   `tasks.run_openfoam_case`: mesh → `decomposePar` (se
   `processors > 1`) → solver (`mpirun -np N … -parallel` o seriale) →
   `reconstructPar` → `foamToVTK -ascii`. Ogni passo scrive
   `log.<step>`.
7. **Annullamento** — `POST /api/jobs/{id}/cancel` imposta
   `cancel:{job_id}` su Redis e revoca il task se è ancora in coda. Il
   worker controlla il flag ogni secondo e termina l'**intero process
   group** (OpenFOAM e figli MPI), non un singolo PID; il processo Celery
   non viene ucciso, così può fare pulizia.
8. **Monitoraggio** — la UI tiene aperto un WebSocket
   (`WS /api/live/case/{id}`) che spinge, una volta al secondo, le code
   di log cambiate e i residui più recenti, con il polling HTTP come
   fallback. Il pannello inferiore del workspace e la pagina Runs usano
   lo stesso hook.
9. **Risultati** — l'output di `foamToVTK` viene letto dai viewer del
   browser e da trame, che monta lo stesso volume in sola lettura.

## Stato del frontend

La configurazione sul server è la fonte di verità. All'apertura di un
progetto `ProjectLayout` chiama `GET /api/cases/{id}` e idrata lo store
del wizard una volta per progetto (mesh, fisica, boundary condition e STL
selezionato). I refetch causati dagli upload non sovrascrivono le
modifiche in corso.

`buildCaseConfig` e `configToWizard` in
`frontend/src/lib/configMapping.ts` sono le due direzioni del mapping,
coperte dai test Vitest. Il **solver** è derivato dalle scelte fisiche
(stazionario/transitorio × incomprimibile/comprimibile/scambio termico):
pannello e configurazione salvata non possono più divergere.

`VITE_API_KEY` viene iniettata a build-time da `setup.sh` / `make
frontend`, perché il lucchetto API è un header HTTP che un bundle
statico può conoscere solo alla compilazione.

## Viewer dei risultati

Due viewer nativi, entrambi three.js (lo stack già usato per anteprima
geometria e mesh), più trame.

| Modulo | Responsabilità |
|---|---|
| `lib/vtp.ts` | parser `.vtp` (PolyData) ASCII con `DOMParser`; connectivity/offsets → triangoli (ventaglio), array di punto |
| `lib/vtu.ts` | parser `.vtu` (UnstructuredGrid) ASCII; a espressioni regolari, perché un DOM di milioni di numeri costa più memoria del dato |
| `lib/volume.ts` | topologia delle celle, sezioni piano/iso, poligonizzazione, integrazione delle linee di flusso |
| `lib/colorRange.ts` | range completo e percentili 2–98%, sicuro con `NaN` |
| `lib/palette.ts` | palette condivisa dei campi e colori per vertice |
| `lib/vtkPaths.ts` | tempo e nome patch da un percorso VTK, tempi per patch |
| `components/viewport/VtkViewer.tsx` | superfici delle patch, piano di taglio, screenshot, animazione |
| `components/viewport/VolumeViewer.tsx` | sezione / iso-superficie / linee di flusso sui `.vtu` |
| `components/viewport/CameraRig.tsx` | inquadratura proporzionale al bounding box |

Note di progetto:

- **Una sola routine di intersezione per entrambe le viste.** Una cella è
  convessa e il suo campo lineare, quindi taglio piano e iso-superficie
  producono entrambi un poligono convesso sugli spigoli della cella.
  Raccogliere le intersezioni, ordinarle per angolo attorno al centroide e
  triangolare a ventaglio dà superfici senza crepe condivise tra celle
  vicine, per esaedri, tetraedri, cunei e piramidi.
- **Linee di flusso** con integrazione midpoint (RK2), hash spaziale
  uniforme sui vertici della mesh e media pesata sull'inverso della
  distanza degli 8 vertici più vicini. È un'approssimazione e la UI lo
  dice; evita una ricerca della cella contenente il punto a ogni passo di
  integrazione.
- **Niente vtk.js.** Il suo lettore XML non si carica in modo affidabile
  con Vite (catena di dipendenze CommonJS interna: `Class extends value
  undefined`) e il viewer restava su "Caricamento" per sempre. Un parser
  del sottoinsieme che `foamToVTK` scrive è costato meno che inseguire
  un'interazione del bundler, e ha tolto una dipendenza.

## Moduli del backend

| Modulo | Responsabilità |
|---|---|
| `app/models.py` | modelli Pydantic: allow-list solver/turbolenza/tipi patch, validazione dominio e raffinamenti, copertura BC↔patch, cfMesh interno/esterno |
| `app/templates_generator.py` | dizionari `system/` e `constant/`; blockMesh, snappyHexMesh, cfMesh (con `localRefinement` e `changeDictionary`), termodinamica |
| `app/foam_templates/fields.py` | campi `0/` scritti con foamlib, escaping strutturale |
| `app/cfmesh_domain.py` | STL del dominio esterno: box diviso in `inlet`/`outlet`, oggetto come `walls`; lettore STL ASCII e binario |
| `app/domain_auto.py` | dimensionamento del dominio dal bounding box, rapporto di blocco |
| `app/case_series.py` | parsing `forces.dat` e `residuals.json`, generazione CSV |
| `app/residuals.py` | residui più recenti dai log del solver |
| `routers/validation.py` | controlli su parentesi e patch dei dizionari generati |
| `app/security.py`, `app/sessions.py` | cookie/API key, verifica scrypt, sessioni su Redis |
| `worker/tasks.py` | passi dei job, lock, annullamento, quality gate, export VTK |
| `worker/mesh_export.py` | estrazione superficie con PyVista → anteprima `.glb` |

## Dati su disco

```
/data/cases/{case_id}/
├── case.json             metadati, ultimo job, storico run (max 50)
├── config.json           configurazione validata (fonte di verità)
├── 0/                    campi iniziali (U, p, T, k, omega/epsilon, nut…)
├── constant/             transport/thermo/turbolenza, g, polyMesh, triSurface
├── system/               controlDict, fvSchemes, fvSolution, meshDict…
├── log.<step>            stdout/stderr di ogni passo
├── postProcessing/       mesh_report.json, residuals.json, report.json,
│                         mesh_preview.glb, forces/<t>/forces.dat
└── VTK/<caso>_<tempo>/   internal.vtu + boundary/*.vtp
```

`constant/triSurface/<stem>_domain.stl` è un file **derivato** per cfMesh
esterno: ricostruito a ogni salvataggio della configurazione, mai
modificato a mano.

## Perché servizi separati

- **api** resta reattiva in millisecondi mentre un solver gira per ore:
  il lavoro pesante non avviene mai nel processo delle richieste.
- **worker** ha CPU/RAM dedicate (`mem_limit`, `cpus`) ed esegue un job
  OpenFOAM alla volta; `--pool=solo` è necessario perché prefork faceva
  morire OpenFOAM con SIGSEGV (-11) durante il meshing.
- **viz** mantiene stato di rendering/sessione che non appartiene
  all'API stateless; un crash del viewer non può bloccare meshing o
  polling.
- **redis** è broker/backend Celery, deposito del flag di cancellazione e
  delle sessioni (con fallback in memoria per esecuzioni a processo
  singolo).

## Livelli di validazione

| Livello | Cosa protegge |
|---|---|
| Browser | feedback immediato, coerenza BC↔patch, STL obbligatorio per snappyHexMesh/cfMesh |
| Pydantic (`models.py`) | solver, modelli di turbolenza e tipi patch ammessi; dominio sensato; copertura BC↔patch; injection nei dizionari |
| API job (`jobs.py`) | rivalida `config.json` modificato a mano prima di accodare |
| Worker (`tasks.py`) | ultima linea prima che `solver` diventi `argv[0]`; allow-list, pre-check file, quality gate |
| Validazione mesh | rifiuta mesh inutilizzabili prima che il solver ci perda ore |

## Autenticazione e aggiornamenti live

- **Sessioni** (`sessions.py`, `routers/auth.py`): la password si
  configura con `AUTH_PASSWORD`/`AUTH_PASSWORD_HASH` ed è verificata con
  `hashlib.scrypt`. Il login crea un token casuale in Redis con TTL e lo
  restituisce come cookie `HttpOnly` + `SameSite=Lax`.
  `security.require_auth` accetta quel cookie oppure una `X-API-Key`
  valida, così script e CI continuano a funzionare. Il logout cancella la
  chiave in Redis: la sessione è revocata lato server, non solo
  dimenticata dal browser. I tentativi falliti sono limitati per IP.
  Senza Redis lo store usa un dizionario in memoria (solo con un processo
  uvicorn).
- **WebSocket** (`routers/live.py`): autenticato nell'handshake con lo
  stesso cookie (i browser non possono impostare header custom su un
  WebSocket) o con un parametro `token`; spinge solo le code cambiate più
  i residui più recenti, una volta al secondo.

## Limiti noti

- Un solo account e nessun ruolo: le sessioni autenticano l'unico utente
  configurato. Un vero multiutente richiede uno store utenti e la
  proprietà dei casi.
- Un solo processo trame: due tab condividono caso e stato della camera.
- Concorrenza worker fissa a un job; più job in parallelo richiederebbero
  una ripartizione di CPU/RAM per job.
- Nessun database: i metadati dei casi vivono in `case.json`.
- Nessuna suite Playwright: il flusso UI è coperto da typecheck, build e
  test unitari, non da test end-to-end nel browser.
