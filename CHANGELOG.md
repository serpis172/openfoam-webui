# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/). Versioning: [SemVer](https://semver.org/).

## [Unreleased]

### Fixed
- **21° ciclo — Logo, dashboard, risorse e avvio (21/12/2026)**
  - **Logo**: nuovo SVG server rack + monitor con streamlines CFD; più grande nella Topbar (`w-20 h-11`) e allineato in `docs/images/logo.svg`, README e manuali.
  - **Dashboard**: rimossa la sezione compatta "Percorso rapido" (resta il riquadro iniziale quando non ci sono progetti).
  - **Pannello Risorse**: temperatura e potenza CPU lette anche da `thermal_zone*`, hwmon `power*_input` (oltre a `*_average`) e RAPL in `/sys/devices/virtual/powercap`; chiavi temperatura/potenza separate (non più scambiate) e solo i package RAPL sommati (niente doppio conteggio dei sotto-domini).
  - **Stato del sistema**: il ping del worker Celery ora aspetta 1.0 s invece di 0.25 s, evitando falsi "Fermo" con job in coda su macchine cariche.
  - **Avvio**: `setup.sh`, `webui.sh` e `make up` usano `docker compose up -d --remove-orphans`, senza più l'avviso dei container orfani.

- **Crash del viewport dopo l'upload geometria (20/12/2026)**
  - `ProjectViewport` e `ProjectLayout` condividevano la query `['geometryFiles', caseId]` con forme diverse (`{files}` contro array): dopo l'upload il viewport andava in errore con `can't access property "some", D.data.files is undefined`.
  - Aggiunto `filesApi.listFolder(caseId, prefix)` in `frontend/src/api/files.ts` (ritorna sempre `{path, size}[]`), usato da `ProjectViewport`, `ProjectLayout` e `useProjectPersistence`; guard `Array.isArray` nel viewport; test di regressione in `ProjectViewport.test.tsx` e mock aggiornato in `useProjectPersistence.test.ts`.

### Changed
- **22° ciclo — Nuovo logo, revisione completa della documentazione, screenshot e diagrammi (21/12/2026)**
  - **Logo**: il componente `Logo.tsx` usa il nuovo SVG (server rack, flussi colorati in ingresso, monitor con streamlines CFD e simbolo ∇); `docs/images/logo.svg` rigenerato con ID statici e colori adatti a sfondo chiaro e scuro; proporzioni 110:62 aggiornate in README e manuali.
  - **Documentazione IT/EN**: manuali, tutorial, architettura, API, deploy e `SECURITY.md` riorganizzati con indici, link incrociati, lingua allineata ai nomi reali dell'interfaccia, accenti italiani corretti e informazioni obsolete rimosse (finding F1–F7 chiusi, `interFoam` disponibile, `cyclic` non offerto dall'editor, formati da `/api/meta`, default forze da caso+STL, traduzione di tutti i codici errore, `WEBUI_CONTROL_ENABLED` e socket Docker, `OPENFOAM_BASHRC`).
  - **Screenshot**: 11 schermate IT e 11 EN rigenerate dall'interfaccia reale (tema chiaro) e organizzate in `docs/images/it/` e `docs/images/en/`; le vecchie immagini piatte di `docs/images/` sono state rimosse.
  - **Diagrammi**: `docs/images/diagrams/workspace.svg` (schema del workspace) e diagrammi Mermaid di flusso di lavoro, deploy, sequenza di job/WebSocket e macchina a stati in ARCHITECTURE, API e DEPLOY IT/EN.
  - **API**: tabelle corrette (mesh-report e report/export prima della nota API-only), aggiunti `forces.invalid_axis`, `run.archive_missing`, `export.not_found`, `system.control_unavailable` e `system.control_failed`, esempio d'errore EN con `detail` italiano.

### Added
- **20° ciclo — Feedback meshing, BC nel viewport, controllo servizi (21/12/2026)**
  - **Campi numerici**: rotazione/spostamento geometria e fattore di scala si azzerano dopo il successo; massimo 3 decimali con virgola o punto (`lib/decimal.ts`) in trasformazioni e dominio mesh.
  - **Dominio mesh**: righe per asse X/Y/Z con Min e Max affiancati (spessore Z in 2D/wedge); coordinate consigliate intere (`floor` sul minimo, `ceil` sul massimo) in `domain_auto.py` e `geometry_analysis.py`.
  - **Leggenda XYZ**: nuovo `AxisGizmo` con etichette `+X/-X/+Y/-Y/+Z/-Z` in viewport e risultati; clic per orientare la camera.
  - **Meshing**: spinner solo sulla fase Mesh; job attivo persistito in `meshJobStore` (localStorage per progetto) e adottato dallo storico (`kind: mesh`); `GET /api/jobs/{job_id}` espone `log_tail` (ultime 40 righe di `log.<step>`) e `worker_online`; `JobProgressCard` mostra log in diretta e avviso worker offline. I job di sola mesh non accendono più la fase Simulazione.
  - **Boundary conditions**: card **Patch del caso** con hover (`viewportStore.hoveredPatch`) che evidenzia le facce nel viewport (`PatchHighlight`), hover sulle righe tabella e clic che apre il dialog precompilato (tipo e velocità/pressione di default); sezione tipi/preset richiudibile.
  - **Controllo servizi**: `POST /api/system/restart` e `/stop` (admin, Docker Engine API via socket unix, ordine worker→redis→api); pulsanti in Impostazioni con conferma per l'arresto; `scripts/webui.sh start|stop|restart|status|logs`, target `make start|stop|restart`, socket Docker in `docker-compose.yml`, `WEBUI_CONTROL_ENABLED` in `.env.example`; nuovi codici errore `system.control_unavailable`/`system.control_failed`.
  - **Crash "undefined is not a constructor" su Simulazione**: rimosso il `codeSplitting` manuale con `maxSize` da `vite.config.ts`, che spezzava echarts in chunk circolari; chunking automatico e `chunkSizeWarningLimit` a 1200 kB.
  - **Documentazione**: nuovo `docs/images/logo.svg` (logo nel README e nei manuali), README/manuali IT/EN aggiornati con comandi e funzioni del ciclo, API IT/EN con `/api/system/*`, `log_tail`, `worker_online` e dominio intero, ROADMAP §20.
- **19° ciclo — Geometria, forme dominio, risultati e viewport (20/12/2026)**
  - **Ruota e sposta geometria**: `POST /api/geometry/{id}/transform` con `translate` (metri) e `rotate` (gradi attorno al centro della bounding box, X→Y→Z); backup in `constant/triSurface/.original/`, lock del caso; card `GeometryTransformCard` nella pagina Geometria.
  - **Dominio mesh per asse**: min e max separati per x, y e z (`mesh-domain-min/max-{x,y,z}`), in 2D solo X/Y con spessore Z e `cells[2]=1` anche nel mapping; niente più bounding box 3D quando è selezionato 2D.
  - **Forme dominio predefinite** (`domain_shape` in `MeshSettings`, solo blockMesh 3D): `box` (rettangolo/parallelepipedo), `cylinder` (O-grid a 5 blocchi, `arc`), `duct_circular_inlet` (ingresso circolare, uscita rettangolare); validazione in Pydantic e test che rileggono il `blockMeshDict` con foamlib.
  - **Risultati**: campi derivati lato server `p_total`, `vorticity`, alias `wall_heat_flux`; streamlines attive di default e superficie con opacità 0,7 (contorni leggibili); etichette IT/EN dei campi (`lib/resultFields.ts`) e nuovo file `i18n/en/phase19.ts`.
  - **Viewport con ombre**: `Canvas shadows`, luce direzionale con `castShadow`, `ShadowFloor` (`shadowMaterial`) e `castShadow`/`receiveShadow` su mesh STL/GLTF/OFB e linee.
  - **Nuovo logo**: SVG inline `Logo.tsx` (monitor stilizzato con simbolo gradiente OpenFOAM e streamlines) nella Topbar; pannello Fisica a colonna singola (materiale sopra, solver raccomandato sotto) con griglie e testi che non escono dai box.
- **18° ciclo — Navigazione fasi, progressi job, header e scala geometria (20/12/2026)**
  - **Navigazione fasi**: passi del progetto precedente/successivo con stato disabilitato leggibile (contrasto corretto), vista persistente.
  - **Barre di avanzamento**: `JobProgressCard` e `jobProgress.ts` con fasi, messaggi e avanzamento stimato; backend `app/job_progress.py` con `progress` e `started_at` in `GET /api/jobs/{job_id}`.
  - **Header risorse e job**: `HeaderStatus.tsx` con CPU/RAM/disco e job in corso aggiornati a polling (4 s con job attivi, 5 s senza), collegato a `/api/meta/resources` e `/api/jobs`.
  - **Scala geometria**: `POST /api/geometry/{id}/scale` con `factor > 0`, backup `.original` e card `GeometryScaleCard`; test mirati in `test_geometry_router.py`, `test_job_progress.py`, `phase18UI.test.tsx`, `Layout.test.tsx`.
- **Fix 19° ciclo**:
  - **Falso stato "In coda" del meshing**: `GET /api/jobs/{job_id}` ora restituisce `status` mappato e `kind` (`RUNNING`/`STARTED`/`RETRY` restano attivi); `MeshPage` usa `status` con fallback `mapJobState`, mostra "preparazione" finché il primo poll non arriva e non dice più "in coda" senza un job reale; polling terminato solo sugli stati finali.
- **17° ciclo — Audit, pulizia e documentazione (20/12/2026)**
  - Audit statico completo di backend, worker, frontend, script, CI e documentazione con 16 finding classificati (7 P1 funzionali, 8 P2 contratti/pulizia, 1 P3 minore) e piano a fasi in `ROADMAP.md` §17.
  - Documentazione IT/EN riscritta e allineata al codice: manuale utente, tutorial, architettura, API e deploy; corretti cookie `ofweb_session`, `store` di `/api/auth/mode` (`redis|memory`), sezione duplicata in ARCHITECTURE, selezioni nominate e template, formati geometria, default forze/export, elenco codici errore, archivio cicli 1–15.
  - `backend/tests/test_docs.py` esteso con i nuovi controlli (cookie/store, sezioni non duplicate, codici errore, sezione 17 della ROADMAP).
  - **Fase A — Bug P1**: chiave query `res-fields` con `time` e min/max aggiornati al cambio tempo; directory utenti per condivisione owner non admin; formati geometria derivati da `ALLOWED_GEOMETRY_EXTENSIONS` via `/api/meta`; `cyclic` rifiutato/rimosso dalla UI; `interFoam` con i 4 campi multifase nel round-trip; riferimenti forze e PDF dal caso con polling sospeso a scheda nascosta; traduzione IT/EN di tutti i codici errore con test di parità; upload triSurface con whitelist estensioni.
  - **Fase B — Contratti e funzioni scollegate**: `/api/meta` come sorgente unica (solver, estensioni, comandi, `patch_rules`) con fallback locale e hook `useMeta`; endpoint senza UI dichiarati API-only e rimossi `projectsApi.validate`/`runsApi.report`; form mesh per mesher con slider `volumeRefinement`; WebSocket con `pong` fuori dall'updater, `t` nelle dipendenze e polling `pollWhileVisible`; a11y/i18n e download con segmenti codificati (`encodePathSegments`); rimossi tutti i 32 `any` non-test. Hotfix `937f0a1` per il viewer GLTF/STL senza camera.
  - **Fase C — Pulizia e duplicazioni**: rimosso `LogConsole` e membri store morti, `Health` in `lib/health.ts`, `docsUrl` in `lib/docs.ts`; pulizia TTL unica nel worker (`tasks.cleanup_old_cases` con `ttl_days`), `POST /api/cases/cleanup` accoda il task; pipeline worker senza import circolare `import tasks as _t` (`bind_ops` + test AST); regole patch condivise in `app.constants` ed esposte da `/api/meta` (`patch_rules`) con test di parità; commento Vite `:5173` e `CASE_ROOT` rimosso da `.env.example`; docs IT/EN aggiornate. Hotfix `c1acb44` per i test della pulizia accodata.
  - **Fase D — Prestazioni e qualità**: default React Query condivisi in `lib/queryClient.ts` (`staleTime` 30 s, retry 1, niente refetch al focus) e test che verifica una sola richiesta con debounce; `ruff format --check` su backend/worker e `mypy` sui moduli core come gate del job `lint`; versioni condivise allineate (`numpy>=2.5.5,<2.6`, `trimesh==4.4.9`) con lock dei pin diretti `backend/requirements.lock` e `worker/requirements.lock` usati dai Dockerfile e test di parità/lock; formattazione ruff di backend e worker. D4 (verifica reale Docker/OpenFOAM/GPU) non eseguita in VM e rimandata alla Fase G.
  - **Fase E — Documentazione e verifica**: manuale, architettura e deploy IT/EN aggiornati (gate CI, lock, versioni allineate, rimossa la nota del bug F1 ormai risolto); `test_docs.py` con controlli su esito 17° ciclo, gate CI, lock e assenza di workaround obsoleti; ROADMAP con stato fasi A–E, esito §17.6 e traiettoria aggiornata.
- **16° ciclo — Monitoraggio risorse e Fasi A–C del debito tecnico (19/12/2026)**
  - **Monitoraggio risorse**: `GET /api/meta/resources` (`backend/app/resources.py`) con CPU per core,
    totale e package fisici (multi-CPU), temperatura/potenza (hwmon/RAPL), RAM, GPU NVIDIA (`nvidia-smi`)
    e AMD (sysfs) con uso/VRAM/temperatura/potenza, disco di `DATA_ROOT`; card `ResourceMonitorCard`
    nella Dashboard; tipi e chiavi i18n nuove; nessuna dipendenza nuova.
  - **Fase A**: `routers/jobs.py` diviso in `routers/jobs/` (`state`, `locks`, `reconcile`, `runs`,
    `logs`, `export`, `ws`), test di parità AST `fsutil`/costanti backend-worker, `ApiError` in tutte le
    rotte, logging JSON opzionale (`LOG_FORMAT=json`) con `X-Request-ID`/`request_id` in API e worker,
    heartbeat WebSocket (ping 20 s, timeout 60 s, chiusura 4408, `pong` dal client), pulizia TTL spostata
    nel beat del worker (`tasks.cleanup_old_cases`, `celery -B`), `/api/health` con `disk.writable`,
    `disk.low_space` (`MIN_FREE_MB`) e `status: degraded`, worker in `venv` `/opt/venv` senza
    `--break-system-packages`, job `e2e` con Redis reale e verifica login/sessione/WebSocket.
  - **Fase B**: SQLite `DATA_ROOT/webui.db` (`cases`, `runs`, `job_index`) con scrittura duale,
    import idempotente da `case.json` e fallback su filesystem (`DATABASE_ENABLED`, `DATABASE_PATH`);
    `GET /api/cases/summary`; ADR in `ARCHITECTURE.md`; `scripts/backup.sh` include copia consistente
    del DB.
  - **Fase C**: i18n diviso in `i18n/en/{common,dashboard,project,mesh,simulation,results,settings}.ts`;
    `MeshSettingsForm` diviso in `MeshTypeSection`, `RefinementSection`, `MeshDomainSection`;
    documentazione IT/EN e `test_docs.py` aggiornati (API, ARCHITECTURE, DEPLOY, README, SECURITY,
    ROADMAP).
- **15° ciclo — Fasi A–F (18/12/2026)**
  - **Fase A**: header di sicurezza, `/docs`/`openapi.json` chiusi in produzione, controlli di avvio
    (`API_KEY`, credenziali, CORS), `users.json` fail-closed con backup `.corrupt`, revoca sessioni con
    `auth_version`, rate limit IP+username con backoff e `TRUSTED_PROXIES`, CSRF (`Origin`/`Sec-Fetch-Site`
    + token doppio `ofweb_csrf`/`X-CSRF-Token`), `SESSION_COOKIE_SECURE` con avviso all'avvio.
  - **Fasi B–C**: errori di caricamento distinti (404 vs errore reale, retry/backoff, Riprova), migrazione
    `ui_state.json` con `version`, passi del progetto da dati reali, dialoghi e menu accessibili (Escape,
    focus trap, ruoli ARIA), UI utenti completa con ruoli/sessione/scadenza, command palette.
  - **Fase D**: UI bilingue IT/EN con selettore lingua e 131 nuove chiavi; errori API strutturati
    `{detail, message, code, params}` (`errors.py`) tradotti dal frontend; nuovi test `phaseBCDE.test.tsx`.
  - **Fase E**: `/api/meta` unico per la UI, whitelist condivise (`constants.py`), worker diviso in
    `mesh_pipeline.py`, `run_pipeline.py`, `postprocessing.py`, `terminal.py`; cache risultati LRU con
    voci e budget (`RESULTS_CACHE_MAX_ENTRIES`, `RESULTS_CACHE_BUDGET_MB`) e cache superficie; quote
    (`MAX_CASE_STORAGE_MB`, `MAX_TOTAL_STORAGE_MB`, 507), pulizia TTL periodica
    (`CASE_CLEANUP_INTERVAL_SECONDS`), health con `worker`/`queue`/`disk`, `list_files` con
    `prefix`/`exclude`/`depth`, debounce ricerca dashboard e vista persistente.
  - **Fase F**: API IT/EN riscritte (tutte le rotte, `/api/auth/*`, ruoli/condivisione, forze, confronto,
    report, WebSocket, errori strutturati); ARCHITECTURE con versioni reali, mappa security e Celery;
    cfMesh con una sola verità (incluso nel pacchetto OpenFOAM ESI v2406 e verificato in build, non ancora verificato su run reale);
    ROADMAP con indice/stato e cicli 1–14 in `docs/archive/`; DEPLOY con backup/ripristino `users.json`,
    rotazione `API_KEY`/`REDIS_PASSWORD`, revoca sessioni, rate limit dietro proxy, quote/cache/TTL.
    Test di accettazione in `backend/tests/test_docs.py`.
- **Verifica su macchina vera**: `scripts/real_machine_check.py` ora mostra `code`/`params` degli errori,
  allega la coda dei log del caso ai job falliti, aggiunge suggerimenti ASLR/librerie per crash con
  segnale (`rc=-11`) e richiede `--stl` per snappyHexMesh/cfMesh (`make check-real` usa blockMesh senza STL).
- **Archivi**: `MESHING_FIXES.md` e `docs/AUDIT_PROMPTS.md` spostati in `docs/archive/`; rimosso lo stub
  `ARCHITECTURE.md` di root (restano `docs/it/ARCHITECTURE.md` e `docs/en/ARCHITECTURE.md`).
- **CI**: job worker con copertura su tutti i moduli (nuovi test `worker/tests/test_split_modules.py`,
  copertura 92% con soglia 85%); corretti i due errori eslint nei test frontend (`container`
  inutilizzato). Il SIGSEGV di `blockMesh` in CI e nel worker era causato dal wrapper
  `bash -c 'source "$1"; ...'`: OpenFOAM inoltra `"$@"` a `config.sh/setup` e con il percorso di
  bashrc in `$1` richiama se stesso fino allo stack overflow. `foam_command` e i test di integrazione
  ora azzerano i parametri posizionali prima di `source`; il job `openfoam-integration` pubblica
  l'estratto dei fallimenti come annotazione; docker compose copia `.env.example` in `.env` e
  `backend/Dockerfile` usa `python:3.12-slim` (le dipendenze pinnate non hanno ruote per 3.15).
- **14° ciclo — race case.json e indice metadati per list_cases**: lock su file
  (`case_json_lock` in `fsutil`, rientrante nello stesso thread) attorno a ogni
  read-modify-write di `case.json` (API e worker); cache dei metadati per caso
  con invalidazione per stat in `routers/cases.py`; indice Redis
  `case:metadata-index` con fallback di ricostruzione; `load_case_meta`,
  `index_case_metadata`, `remove_case_metadata`, `list_indexed_case_metadata`,
  `rebuild_case_metadata_index`, `invalidate_case_meta_cache`. Test aggiunti in
  `test_jobs.py` (cache che evita riletture e ricarica su modifica).
- **11° ciclo — P1-1/P1-2 (Celery, storico run, cache)**: configurazione Celery del worker allineata
  al backend (`task_acks_late`, time limit, `result_expires` 7 giorni); storico run persistito in
  `case.json` (`status`, `finished_at`, `error`) e riconciliato all'avvio; indice Redis
  `job:case-index` per `find_case_for_job` O(1); cache di `users.json` e client Redis riusato con
  PING in cache breve. Test aggiunti in `test_jobs.py`, `test_auth.py`, `test_users_roles.py` e
  `worker/tests/test_tasks.py`.
- **10° ciclo — multiutente, ruoli e condivisione**: utenti locali in `DATA_ROOT/users.json`
  (hash scrypt, ruoli `admin`/`user`), API `/api/users` (solo admin, protezione dell'ultimo admin),
  `owner`/`shared_with` nei casi, elenco casi filtrato per accesso, `PUT /api/cases/{id}/share`,
  controllo accessi su job, WebSocket, terminale e file. UI: pannello Utenti in Impostazioni e
  dialogo Condividi nel progetto. `AUTH_USERNAME`/`AUTH_PASSWORD` restano come admin di bootstrap.
- **10° ciclo — API_KEY fuori dal bundle**: rimossi `VITE_API_KEY` da codice, Dockerfile,
  `docker-compose.yml`, setup e `.env.example`; il browser usa solo il cookie di sessione HttpOnly.
  `API_KEY` resta per script/CI (`X-API-Key`, primo messaggio WebSocket). Con `API_KEY` impostata la
  UI richiede un account.
- **10° ciclo — LES/DES**: modelli `WALE`, `Smagorinsky` (LES) e `kOmegaSSTDES`,
  `SpalartAllmarasDES` (DES) in whitelist, configurazione `simulationType LES`/`LESModel` e campi
  `0/nut`, `k`/`omega` o `nuTilda`; pulsanti nella UI Fisica.
- **10° ciclo — mesh wedge**: `dimension: "wedge"` (solo blockMesh), settore di 5° attorno all'asse
  x, 6 vertici, patch `front`/`back` di tipo `wedge`; UI e BC automatiche.
- **10° ciclo — GPU benchmark harness**: `scripts/gpu_benchmark.py` (executor `none`/`omp`/`cuda`
  via API, tempi e speedup). Non eseguito in questa VM (niente GPU/Docker): va lanciato su macchina
  GPU con `docker-compose.gpu.yml`.

### Changed
- Documentazione IT/EN aggiornata (API, DEPLOY, README, SECURITY) per account locali, ruoli,
  condivisione, API key non più nel bundle, LES/DES e wedge.
- Test: backend 282 passati/5 saltati (nuovi `test_users_roles.py`, `test_les_wedge.py`); worker
  102/1; frontend 50 file/384 test, copertura 97,21/88,97/96,87/97,88; nuovi test `UsersCard` e
  `ShareDialog`.

- **D9 — copertura sotto il 90%**: test aggiunti in `BoundaryConditions.test.tsx`, `Physics.test.tsx`,
  `MeshPage.test.tsx`, `Dashboard.test.tsx`, `SettingsPage.test.tsx`, `Simulation.test.tsx`,
  `Viewport.test.tsx` (con `VITE_API_KEY` stubbato e lettura della chiave dentro il loader),
  `availablePatches.test.ts`, `apiModules.test.ts` (compare e report), `Layout.test.tsx` (Ricarica
  di ErrorBoundary), `useProjectPersistence.test.ts` (STL e BC di default con `snappyHexMesh`);
  nuovi `CompareChart.test.tsx` e `uiPrimitives.test.tsx` (ConfirmDialog, Dialog, Card). Nessun file
  sotto il 90% di statements; `GLTFModel` legge la API key nel callback.
- **D10 — Playwright in CI**: nuovo job `e2e` in `.github/workflows/ci.yml` (backend con
  `DATA_ROOT=/tmp/ofw-data`, `AUTH_MODE=off`, Redis locale; Chromium installato; report caricato in
  caso di errore). `smoke.spec.ts` crea un progetto via API; nuovo `a11y.spec.ts` con `axe-core`
  (WCAG 2.0/2.1 A+AA) su Dashboard, Impostazioni, le 7 pagine di progetto, tema scuro, tema chiaro e
  lingua inglese.
- **D11 — contrasto rimisurato con axe**: token `--bad-strong` e `--ok-strong`, `--destructive`
  più scuro in tema chiaro, colori semantici (`--success`, `--warning`, `--danger`, `--info` con
  `-foreground`) con varianti chiare/scure. Sostituiti `text-bad`/`text-ok` su sfondi chiari con le
  varianti strong e `text-amber-600` con `text-amber-800`. Contrasto calcolato ≥ 4,87:1 in entrambi
  i temi.

### Fixed
- **Race su case.json**: scritture concorrenti (API + worker) serializzate con
  lock su file; niente piu' aggiornamenti persi su `runs`, `last_job_id`,
  metadati.
- **Storico run scaduto**: dopo la scadenza del result backend Celery (24 h) le run concluse tornavano
  "queued" e `DELETE /api/jobs/case/{id}/runs/{id}` le rifiutava con 409. Ora l'esito è persistito in
  `case.json`, le run perse vengono riconciliate all'avvio e le run concluse si eliminano anche con
  meta Redis mancante.
- **Dialoghi e command palette trasparenti**: mancavano i colori `card` e `popover` in
  `tailwind.config.js` (`bg-card`/`bg-popover` non generavano CSS). Ora il contenuto dei dialoghi è
  opaco e leggibile (errore trovato con axe e screenshot in browser).
- **Accessibilità dei form**: `BCEditDialog` collega ogni label a input/select (`htmlFor`/`id` o
  `aria-label` per le tre componenti della velocità e la temperatura); `PhysicsWizard` e
  `MeshSettingsForm` hanno label associate; `GeometryUpload` ha nome accessibile su input e Rimuovi;
  la tabella BC ha nomi accessibili su Modifica/Rimuovi; il bottone lingua dice «IT»/«EN» anche al
  lettore di schermo.
- **Layout pannello BC**: la pagina Condizioni al contorno usa una colonna sola nel pannello stretto
  (prima tre colonne schiacciate); i tipi di mesh vanno a 2 colonne così `snappyHexMesh` non viene
  tagliato.
- **Contrasto**: stato vuoto del viewport 3D leggibile in entrambi i temi (classe `dark`), badge
  verdi con testo scuro leggibile, messaggi di errore e avvisi più scuri su sfondo chiaro.

### Changed
- **Test (9° ciclo)**: 48 file e 372 test frontend (erano 46 e 345), copertura
  97,52 / 88,52 / 97,49 / 98,34 (statements / branches / functions / lines), soglie 96 / 87 / 96 / 97.
  `npx playwright test` locale: 5/5 passati (smoke + axe); axe zero violazioni anche su dialogo BC,
  palette comandi, Fisica espansa e Mesh snappy. `axe-core` aggiunto come devDependency.
- **UI guardata in browser**: screenshot e axe su Dashboard, Geometria, Mesh, Fisica, BC (tabella e
  dialogo), File, Risultati, Impostazioni, palette comandi, tema scuro e lingua inglese.
- **Fase 5**: resta non eseguibile in questa VM (niente Docker, binari OpenFOAM/cfMesh, GPU); il
  job e2e in CI è la parte eseguibile qui.


### Added
- **Fase 4 del 4° audit — funzioni mancanti**:
  - **Template reali** (`backend/app/foam_templates/templates.py`): il template scelto alla creazione
    imposta solver, boundary condition, mesh e parametri di run. `heat_transfer` usa
    `buoyantSimpleFoam` con parete calda (`T_type=fixedValue`) e scrive `0/T`; `transient` usa
    `pimpleFoam` con `delta_t=0.01`; un template sconosciuto risponde 422. La modale mostra la nota
    sui valori impostati.
  - **Confronto tra due run**: il worker archivia a fine run residui e `forces.dat` in
    `postProcessing/runs/<job_id>.json`; `GET /api/jobs/case/{id}/compare?run_a=&run_b=` restituisce
    le due serie; nella pagina Risultati il pannello «Confronta run» sovrappone residui (scala log,
    linea continua = run A, tratteggiata = run B) e modulo delle forze.
  - **Report PDF esportabile**: `GET /api/jobs/case/{id}/report/export` genera in Python un PDF 1.4
    (senza dipendenze nuove) con fisica, mesh, boundary condition, residui finali e Cd/Cl/Cm; la
    pagina Risultati ha il bottone «Report PDF (mesh, BC, Cd/Cl)».
  - **Pulizia automatica dei casi vecchi**: `CASE_TTL_DAYS` (default 30, 0 disattiva) e
    `cleanup_old_cases()` rimuovono all'avvio i casi non aggiornati oltre il TTL; i casi con lock
    Redis attivo non si toccano. `POST /api/cases/cleanup` esegue la stessa pulizia su richiesta.
  - **Raffinamento da selezione 3D**: in «Selezioni con nome» il bottone «Regione di raffinamento»
    crea un box `searchableBox` attorno alle selezioni (margine 10%, minimo 0,05 m, nome univoco) e
    i box sono disegnati in arancione nel viewport.
  - **i18n IT/EN (parziale)**: `src/i18n/index.ts` con dizionario italiano→inglese, `useI18n()` e
    scelta lingua in Topbar e Impostazioni (salvata in `localStorage`, aggiorna `<html lang>`).
    Tradotte shell, dashboard, creazione progetto, workspace, File, Simulazione, Risultati,
    Impostazioni, login e pagina Fisica. I form di dettaglio (wizard Fisica, MaterialSelector,
    SolverRecommendation, MeshSettingsForm, BoundaryConditionsPage/BCEditDialog/BCSelector/BCPresets,
    pannelli Geometria, RunsTable, LogViewer, NamedSelectionsCard, CommandPalette) restavano in
    italiano fino a questo ciclo.
- **i18n completo (4.6)**: passaggio `t('...')` su tutti i pannelli di dettaglio
  (`PhysicsWizard`, `MaterialSelector`, `SolverRecommendation`, `MeshSettingsForm`,
  `BoundaryConditionsPage`/`BCEditDialog`/`BCSelector`/`BCPresets`, pannelli Geometria,
  `RunsTable`, `LogViewer`, `NamedSelectionsCard`, `CommandPalette`); 235 nuove voci IT→EN nel
  dizionario. `i18n.test.ts` (4 test) garantisce che ogni `t('...')` del codice abbia la voce EN.
  Default lingua resta l'italiano: il testo renderizzato non cambia.

- **Fase 3 del 4° audit — prestazioni misurate**:
  - l'elenco file del caso si mostra a pagine da 50 con «Mostra altri» (`FilesPage.tsx`);
  - `GET /api/files/{id}/list` pota le cartelle di `exclude` durante `os.walk`, senza leggerle;
  - `GET /api/files/{id}/download-all` invia lo ZIP in streaming (`StreamingResponse` + `zipfile`
    su un buffer non seekable): niente file temporaneo in `/tmp` né `BackgroundTask` di pulizia;
  - polling a scheda nascosta: `pollWhileVisible()` (`src/lib/polling.ts`) usato da `ProjectLayout`,
    `SettingsPage`, `RunsPage` e `RunMonitoring`; con `document.hidden` vero nessuna richiesta parte,
    e al ritorno in primo piano `refetchOnWindowFocus` riprende;
  - worker a 2 job (`--concurrency=2 --prefetch-multiplier=1` in `worker/Dockerfile` e
    `worker/Dockerfile.gpu`), con il lock Redis per caso già presente.
- **Chunk del bundle sotto i 500 kB**: `vite.config.ts` passa da `rollupOptions.manualChunks` a
  `rolldownOptions.output.codeSplitting` (Vite 8) con `maxSize`. Prima → dopo:
  - `react-three` 946,29 kB (gzip 251,79) → `react-three` 211,13 (66,85) + `three` 383,11 (101,73)
    e 365,02 (88,90) + `three` 49,21 (14,64);
  - `charts` 541,94 kB (gzip 183,07) → chunks `charts` da 2,56 a 160,31 kB (gzip massimo 53,09);
  - `index` 415,64 kB (gzip 135,41) quasi invariato; nessun chunk supera 500 kB e l'avviso di Vite
    non compare più.

### Added
- **cfMesh as a third mesher**, next to `blockMesh` and `snappyHexMesh`: `system/meshDict` from
  `generate_cfmesh_dict`, `cartesianMesh` as the mesh step, max/min cell size, and an *internal* /
  *external* domain choice (the external case writes a `_domain.stl` with named patches and runs
  `changeDictionary`). Selectable in the mesh form. cfMesh (`cartesianMesh`) ships with the
  OpenFOAM ESI v2406 package (`openfoam2406-default`); `worker/Dockerfile` checks `cartesianMesh
  -help` at build time. A real cfMesh job has not been run here (see `ROADMAP.md`).
- **Password login with server-side sessions**: `GET /api/auth/mode`, `POST /api/auth/login`,
  `POST /api/auth/logout`, `GET /api/auth/session`. HttpOnly cookie, session in Redis (in-memory
  fallback), scrypt password hash, login rate limit. `require_auth` accepts the session cookie
  (HTTP and WebSocket) or `X-API-Key`. New settings: `AUTH_MODE` (`auto`/`off`/`password`),
  `AUTH_USERNAME`, `AUTH_PASSWORD`, `AUTH_PASSWORD_HASH`, `SESSION_TTL_HOURS`, `SESSION_COOKIE_SECURE`.
  The frontend shows a login page, a reload keeps the session, a 401 sends the user back to it, and
  the top bar has a logout action.
- **Geometry API**: `GET /api/cases/{id}/geometry` (STL analysis), `POST /api/cases/{id}/geometry/repair`
  (repair) and `POST /api/cases/{id}/domain-suggestion` (suggested domain from the geometry).
- **Forces panel** in Simulation and Results: `GET /api/jobs/case/{id}/forces` returns Cd, Cl, Cm over
  time, the centre of pressure (`r = (F × M)/|F|²`) and the balance (residual moment about that point).
  Reference speed, area, density and chord are editable in the panel.
- **Log viewer**: pick a log file, tail 100/500/2000 lines, server-side search (`q`, returns `matches`
  and `scanned`) and a download of the whole file.
- **2D cases** with `blockMesh`: one cell layer along z, `front`/`back` patches of type `empty`, and the
  matching boundary conditions added automatically. `empty` and `wedge` types reach every field
  (U, p, T, k, omega, nut, alphat).
- **Named selections** in the 3D viewport, with rename, delete and “use as probes”.
- `scripts/real_machine_check.py` + `make check-real`: HTTP checks against a real stack, with a Markdown
  report in `reports/`.
- **CSV export** of forces and residuals: `GET /api/jobs/case/{id}/export/forces.csv` and
  `.../export/residuals.csv`.
- **Reynolds number and first-cell height** (`y⁺` = 1 and 30) shown in the Physics step, with the
  suggested turbulence model.
- CI runs on every branch and publishes the failing OpenFOAM output as a `::error` annotation.

### Added
- **Stati di errore veri nella UI**: la Dashboard dice «Impossibile caricare i progetti» con il motivo e
  un pulsante «Riprova» (prima mostrava «Nessun progetto» quando il server rispondeva 502); la pagina
  File ha un ramo d'errore con «Riprova»; Impostazioni usa `retry: 1` e offre «Riprova» subito. La
  rinomina del progetto avvisa con un toast quando il backend la rifiuta (409 job in corso, 500) e
  ricarica il nome quando riesce.
- **`ConfirmDialog`** (`components/ui/ConfirmDialog.tsx`): conferma in stile progetto, con
  `role="alertdialog"`, Esc e «Annulla». Sostituisce `window.confirm` in `ProjectCard`, `FilesPage` e
  `RunsTable`.

### Fixed
- I toast sono annunciati agli screen reader (`role="status"`, `aria-live="polite"`) e la X ha un nome
  accessibile.
- Nomi accessibili sui pulsanti con sola icona: vista griglia/elenco in Dashboard (con `aria-pressed`) e
  collapse della sidebar (con `aria-expanded`).
- La pagina File chiede al backend di escludere `VTK` e i processori MPI (`exclude=VTK,processor`)
  invece di trasferire tutto e filtrarlo nel browser.
- Il pannello proprietà del workspace segue il ridimensionamento della finestra (listener `resize`):
  prima la larghezza restava quella misurata al primo render.
- `formatApiError` traduce lo status HTTP in italiano (`Errore del server (502)`) invece di mostrare
  «Request failed with status code 502» in mezzo a un'interfaccia italiana.

### Changed
- **Test (Fase 4)**: 46 file e 345 test frontend (erano 43 e 334), copertura
  94,17 / 84,65 / 92,24 / 94,93 (statements / branches / functions / lines), soglie 93 / 84 / 92 / 94
  (la copertura scende di mezzo punto perché il codice nuovo ha più rami, non perché manchino test).
  Nuovi test: `RunCompare.test.tsx`, `RefinementSelection.test.tsx`, `i18n.test.ts` (ogni `t('...')`
  usato nel codice ha una voce EN). Backend: **265 passati, 5 saltati** (erano 257 e 5), con
  `backend/tests/test_phase4.py` (template, confronto, PDF, pulizia). Build: `index` 424,25 kB
  (gzip 139,19), nessun chunk oltre 500 kB.
- **Test (Fase 3)**: 43 file e 334 test frontend (erano 42 e 330), copertura
  94,67 / 85,68 / 93,14 / 95,45 (statements / branches / functions / lines), soglie 93 / 84 / 92 / 94.
  Il backend gira anche in questa VM: `pytest` dà **257 passati, 5 saltati** (erano 249 e 5), con
  `test_list_exclude_drops_heavy_folders` e
  `test_download_all_streams_a_valid_zip_without_temp_files` in `backend/tests/test_files.py`.
- **Frontend tests**: `src/api/` is at 99% (was 0%), and every file that was at 0% now has tests:
  mesh, physics, boundary conditions, geometry, files, login, simulation, results viewer, project
  creation, layout (shell, sidebar, top bar, command palette, project workspace), the 3D viewport,
  the `App` router and the `main` bootstrap, plus `ProjectCard` (34%→100%), `useCaseEvents`,
  `useToast` and `configMapping`. Total coverage goes from 26.5% to 94.8% of statements
  (branches 85.6, functions 93.1, lines 95.4) in 42 files and 330 tests, and the Vitest thresholds
  rise to 93 / 84 / 92 / 94 (`statements` / `branches` / `functions` / `lines`). `src/types/` is out
  of the report: it holds only types, so there is no code to run.
- `mesh.dimension = "2d"` is accepted only with `mesh_type = "blockMesh"`. `snappyHexMesh` and
  `cfMesh` do not create the `front`/`back` patches, so the configuration is now rejected (422) with a
  clear message instead of letting the solver fail.
- Run list and residuals are read with one Redis pipeline and from the log tail (2 MB backend, 4 MB
  worker) instead of one round trip per run and the whole log file.
- The login page replaces the whole app when a password is set: no request is sent before the session
  is known, so there is no flash of a 401 error.
- The pressure value typed in a boundary condition is the value written into the dictionary
  (`pressure` in `physics`, default 0).
- `worker` accepts `cfMesh` in `check_mesh_inputs`, else it still rejects unknown mesh types.

### Not ported from the source branch
- Browser vtk.js viewer (`44354ec`, `2aaa1ff`): results stay server-side (PyVista) and are drawn with
  three.js. A second viewer would have been dead code.
- Apache license: this project is MIT; the two licenses cannot coexist.
- Commits already present in equivalent form on `main` (Redis lock, degenerate meshes, export, UI
  fixes) were not duplicated.


### Fixed
- **P0 audit — file API metadata bypass**: `case.json` non è più scrivibile/caricabile/cancellabile via
  `PUT/POST/DELETE /api/files/...` (403); `config.json` non è più caricabile via upload (400), resta solo
  il percorso `PUT .../text/config.json` con validazione `CaseConfig`. Upload atomico su file temporaneo
  con `fsync`, permessi preservati e `os.replace`: un upload fallito o troppo grande non distrugge più
  il file esistente e non lascia file temporanei.
- **P0 audit — ultimo amministratore**: `update_user`/`delete_user` valutano lo stato appena modificato in
  memoria (non rileggendo il disco) e coprono anche la declassazione a `user`; il bootstrap viene contato
  quando non è oscurato da un utente locale. 422 se resterebbe zero admin attivi, 200 con un secondo admin
  o con il bootstrap.
- **P0 audit — lock su job accodati**: `_dispatch` e `POST /api/terminal/exec` lasciano un marcatore
  `queued` su `lock:case:<id>` che il worker sostituisce col proprio token all'avvio; il caso resta occupato
  (409 su secondo job, scritture file, delete e pulizia) finché il job non parte. Cancel e errore di
  dispatch rilasciano il marcatore; TTL di sicurezza di un'ora.
- **P0 audit — pulizia solo admin**: `POST /api/cases/cleanup` richiede ruolo `admin` (403 altrimenti).

### Changed
- Test: backend 294 passati/5 saltati (erano 282/5), con test di regressione per i cinque P0 (file API,
  ultimo admin con e senza bootstrap e con due admin locali, upload atomico, lock su job accodato anche
  terminale e cancel, cleanup admin).

## [5.1.0] — 2026-12-10

### Added
- **OpenFOAM integration job in CI** (`openfoam-integration`): installs OpenFOAM 2406 and actually runs
  `blockMesh`/`snappyHexMesh`/`simpleFoam` on generated dictionaries. The four real tests used to be skipped on every run.
- **Python lint gate** (`ruff`, `ruff.toml`) and **coverage** (`pytest-cov`, Vitest `test:coverage`).
- **`LICENSE`** (MIT) and **`SECURITY.md`** (reporting + threat model); **Dependabot** (pip, npm, actions, docker)
  and a weekly scheduled `pip-audit`/`npm audit` job.
- **HTTP tests for auth and path traversal**, plus new tests for the files, validation, geometry and reports routers
  and for `RunsTable` in the frontend.
- **`worker/fsutil.py`**: atomic writes for `mesh_report.json`, `residuals.json` and `report.json`.

### Changed
- **The frontend is built inside the API image** (`backend/Dockerfile`, multi-stage). `docker compose up -d --build`
  is now enough: no Node on the host, no stale `frontend/dist` bind mount, no separate `make frontend` step.
- **Write endpoints hold the case lock** for the whole write (`/files` upload, text editor, delete, config save,
  `/jobs/run|mesh`, STL repair) instead of only checking it first: a job can no longer start mid-write.
- The API's own lock on a case is a short-lived Redis lock with a renewing TTL for uploads, released with a
  token check (never deletes a worker's lock).
- `results_service` uses an explicit, thread-safe cache (`clear_cache()`/`cache_info()`) keyed by path, mtime **and
  size** instead of `lru_cache(maxsize=1)`; the API no longer pins a mesh it cannot release.
- A truncated `report.json`/`mesh_report.json` now answers 200 with `error` instead of a bare 500, and a corrupt
  `case.json` answers 500 with a readable message.
- `worker` has a real healthcheck (`celery inspect ping`); `ruff` also runs in `make lint`.

### Fixed
- **Boundary names are actually validated**: `blockMeshDict` writes `boundary ( … );`, but the validator only looked
  for `boundary { … }`, so "0/U is missing boundary X" could never fire. `extract_boundary_names` now handles both
  forms (balanced-brace scan, nested patch blocks included).
- 19 unused imports/variables removed from the frontend; `@typescript-eslint/no-unused-vars` is now an **error**.
- `AGENTS`/docs drift: the API reference documents `POST /validation/{id}/validate` again.

### Added
- **Settings page** (`/settings`): theme choice (saved per browser) and live server status from `/api/health`.
  The Help icon now opens the documentation; the unused Profile icon is gone.
- **Dashboard filters** by solver and project status, kept in the query string so a reload keeps them.
- **`DELETE /api/jobs/case/{id}/runs/{run_id}`**: removes a finished run from the history (409 while it runs).
- **Job launch rate limit** (`JOB_RATE_LIMIT_PER_MINUTE`, default 10 per case): a request loop now gets 429.\n- **Production start guard** (`APP_ENV=production`): the API refuses to start without `API_KEY` or with `CORS_ORIGINS=*`.
- **`docs/en|it/DEPLOY.md`**: TLS reverse proxy, backup, update and known limits.

### Changed
- **Routes are lazy-loaded**: three.js and ECharts no longer load with the first page.
- The default `CORS_ORIGINS` is empty (same-origin UI), not `*`.
- CI builds the API image on every pull request (the OpenFOAM worker image stays on `main`).

### Fixed
- **Dark theme was not applied at start**: the store said `dark` but the document had no class, so the first
  toggle click did nothing. The theme now comes from `localStorage` (fallback: system) and is applied before render.
- The product name is **OpenFOAM Web UI** everywhere (the topbar said "OpenFOAM Studio").

### Docs
- "Known limitations" no longer claims a three-volume LRU cache: results processing keeps **one** volume mesh
  (`CACHE_MAXSIZE = 1`). Fixed in both languages.

## [5.0.0] — 2026-12-04

> **Applying this release:** it deletes files (`viz/`, `backend/app/templates_generator.py`,
> `backend/app/mesh_validation.py`, several orphan frontend files). Apply it as a full
> copy (`rsync -a --delete`) or with the provided patch, not by copying single files.

### Added
- **Three-panel workspace** (step tree · persistent viewport · properties) with the ROADMAP §0 palette.
- **Per-project UI state** persisted on the server (`ui_state.json`) and restored on reload.
- **Geometry analysis** (`POST /api/geometry/{id}/analyze`): metrics, watertight check, repair with backup, Reynolds,
  turbulence-model suggestion, first-cell height for y⁺ = 1/30, suggested domain/cells and safe `locationInMesh`.
- **Seed-point (`locationInMesh`) field** in the mesh form and a green marker in the viewport.
- **Run parameters** (velocity, iterations/end time, write interval, Δt, clean start, accelerator) — previously hard-coded constants.
- **WebSocket live events** (`/api/jobs/case/{id}/ws`) with Redis Pub/Sub; polling fallback.
- **Server-side results**: `/api/results/*` (times, fields, surface, slice, clip, streamlines, iso-surface), binary `OFB1` format and a three.js viewer with colormaps, time slider, screenshot.
- **Result thumbnails** generated by the worker and shown on dashboard cards.
- **Distributed Redis lock** per case (`worker/case_lock.py`) and HTTP 409 on busy cases.
- **Degenerate-mesh handling**: `mesh_valid: false` + `quality_issues` for 0 cells / inverted cells; `checkMesh` negative-volume parsing.
- **Files page** (browse/edit dictionaries) and project card menu (duplicate / delete).
- Optional **OGL/Ginkgo** configuration (`run.gpu_executor`), `worker/Dockerfile.gpu`, `docker-compose.gpu.yml` — experimental, unverified on hardware.
- Frontend unit tests (Vitest), generator test matrix (8 solvers × 2 meshers), CI jobs for worker and frontend, `make test`.
- `scripts/demo_data.py` (synthetic dataset for trying the UI without OpenFOAM) and full bilingual documentation with screenshots.

### Changed
- `templates_generator.py` → package `app/foam_templates/dicts.py`; every generated file is re-parsed with foamlib.
- Charts and API now report **initial** residuals (convergence criterion) instead of final.
- Mesh preview is a **GLB** written with trimesh (no OpenGL/X display needed).
- `foamToVTK` file discovery supports XML and legacy layouts; times are sorted numerically.
- Cancel is cooperative; the whole process group is stopped (SIGTERM, then SIGKILL after 5 s).
- Boundary-layer generation uses the user's `firstLayerThickness` (absolute sizes) instead of fixed relative values.
- `/api/files/{id}/list` accepts `prefix`. `GET /api/health` reports Redis state and version. Version 5.0.0 everywhere.
- Results cache keeps a **single** volume mesh and drops cell arrays after the cell→point conversion
  (`pass_cell_data=False`); the API container now has `mem_limit: 8g`, so browsing a large case can no longer
  OOM-kill the UI.
- WebSocket client stops reconnecting on 4401/4404 and surfaces the reason instead of retrying forever; the wizard
  autosave is flushed when the page or project changes instead of dropping the pending debounce.
- Worker steps have their **own** timeout (`blockMesh` 15 min, `snappyHexMesh`/`reconstructPar`/`foamToVTK` 1 h,
  `checkMesh` 10 min) and share the `JOB_TIMEOUT_SECONDS` budget as a total cap; `/terminal/exec` now *holds* the case
  lock for the whole command instead of only checking it (the check-then-run race let a mesh job start meanwhile).
- CI runs `lint` and the typecheck once per PR, tests the frontend on Node 20 and 22, caps every job with a timeout and
  builds the Docker images only on `main` (the OpenFOAM image restarted from scratch on every PR).
- `.env.example` no longer ships a `REDIS_URL` with a placeholder password (compose derives it from `REDIS_PASSWORD`).
- Fonts are system fonts (no Google Fonts request).

### Fixed
- **Empty meshes**: `location_in_mesh` was hard-coded to (0, 0, 0) by the frontend.
- UI state lost on reload / leaking between projects (wizard store was in-memory and global).
- Run status stuck on "preparing": the custom Celery state `RUNNING` was not mapped.
- Orphan OpenFOAM processes after cancel (`revoke(terminate=True)` killed Celery first).
- `snappyHexMeshDict` distance-refinement region referenced a non-existent geometry named `geometry`.
- Compressible/buoyant `fvSchemes` lacked `div(((rho*nuEff)*dev2(T(grad(U)))))` (solver aborted at start).
- Stale residuals/report/thumbnails from the previous run shown during a new run (`clean_case`).
- Final report overwrote the validated mesh report (lost `mesh_valid`, issues).
- `ACTIVE_PROCESSES` leaked entries on cancel/timeout; `SIGKILL` sent even after a clean exit.
- `pyvista==0.43.2` crashed with unpinned latest `vtk`; now `vtk==9.3.1`.
- Clone copied the source case's run history; config save/delete allowed while a job was running.
- **Solver changes were ignored**: dictionaries were generated from the `solver` stored in `case.json` (written only
  at creation), so switching solver in the wizard (e.g. enabling heat transfer → `buoyantSimpleFoam`) kept
  `system/`/`constant/` on the previous solver while the worker ran the new one. The generator now uses
  `config.physics.solver` and keeps `case.json` in sync.
- **Lock bypassed by direct file writes**: the dictionary editor, upload, file delete and STL repair (`analyze` with
  `repair=true`) could rewrite `system/*`, `0/*` or the STL under a running job. They now answer 409 like
  `POST /config`; `ui_state.json` stays writable because OpenFOAM never reads it.
- **`location_in_mesh` default was still `(0, 0, 0)`** in the backend model (only the wizard had the safe value): cases
  created through the API or from a hand-edited `config.json` still produced 0-cell meshes.
- **A cancelled run was reported as `failed`**: the cooperative cancel ends the Celery task in `FAILURE`, so the
  dashboard showed an error. The worker now sets `cancelled:<job>` and the API reports `cancelled` (also in
  `GET /jobs/{job_id}`).
- **State files were written non-atomically**: `case.json`/`config.json` used `write_text`, which truncates, so a
  concurrent `GET` could parse a truncated file and answer 500. They are now written to a temp file and `os.replace`d.
- **Lock could expire mid-job**: the TTL was refreshed only while a subprocess ran, so long non-solver phases
  (thumbnails, GLB export, log parsing) could outlive the 120 s TTL and let a second job start on the same case.
- `clone` copied `VTK/` and `processor*`, making copies slow and heavy for nothing.
- Non-functional "more" menu on project cards; `<img>` thumbnails would 401 with API key set (now fetched with the key).
- Vite proxy did not forward WebSocket upgrades on `/api`.
- Whole log files were read into memory on every poll (now tail-only reads).

### Security
- `FunctionObject.name/patches/fields/type` were interpolated unvalidated into `controlDict` (dictionary/`#codeStream` injection) — now regex/whitelist validated.
- Task `case_id` validated in the worker too (tasks are queueable outside the API).
- `interFoam` supported for incompressible free-surface flows: generates `alpha.water`, two-phase `transportProperties`, `setFieldsDict`, `g`, `p_rgh`, `nut`; the worker runs `setFields` before the solver.

### Removed
- `viz/` (trame viewer container), `backend/app/templates_generator.py`, `backend/app/mesh_validation.py` (unused duplicate), `backend/test/` (duplicate of `tests/`), `.github/workflow/` (typo duplicate of `workflows/`), root `package-lock.json`, orphan frontend components (`Viewport3D`, `BottomPanel`, `PropertiesPanel`, `ProjectWorkspace`, …), `@monaco-editor/react` (unused).

### Not implemented (see ROADMAP.md)
cfMesh, named selections / per-region refinement from the 3D view, `interFoam`, vtk.js client-side loading (replaced by server-side processing, rationale in the architecture doc).

## [4.0.0] and earlier
See git history and `ROADMAP.md` (security hardening, foamlib field migration, trame viewer).
