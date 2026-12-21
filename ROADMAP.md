# Roadmap — OpenFOAM Web UI

> 🇮🇹 Diario tecnico interno (in italiano). Documentazione utente:
> [manuale IT](docs/it/README.md) · [manual EN](docs/en/README.md) ·
> [API IT](docs/it/API.md) · [API EN](docs/en/API.md) ·
> [architettura](docs/it/ARCHITECTURE.md) · [deploy](docs/it/DEPLOY.md) ·
> [changelog](CHANGELOG.md).

## Indice

- [Stato attuale](#stato-attuale)
- [Cosa resta aperto](#cosa-resta-aperto)
- [Archivio dei cicli](#archivio-dei-cicli)
- [22° ciclo — Nuovo logo, documentazione, screenshot e diagrammi](#22°-ciclo--nuovo-logo-documentazione-screenshot-e-diagrammi-21122026)
- [21° ciclo — Logo, dashboard, risorse e avvio](#21°-ciclo--logo-dashboard-risorse-e-avvio-21122026)
- [20° ciclo — Feedback meshing, BC nel viewport, controllo servizi](#20°-ciclo--feedback-meshing-bc-nel-viewport-controllo-servizi-21122026)
- [19° ciclo — Geometria, forme dominio, risultati e viewport](#19°-ciclo--geometria-forme-dominio-risultati-e-viewport-20122026)
- [18° ciclo — Navigazione fasi, progressi e scala geometria](#18°-ciclo--navigazione-fasi-progressi-e-scala-geometria-20122026)
- [17° ciclo — Audit, pulizia e documentazione](#17°-ciclo--audit-pulizia-e-documentazione-20122026)
  - [17.1 Esito immediato](#171-esito-immediato--crash-geometryfiles-20122026)
  - [17.2 Metodo e misure](#172-metodo-e-misure)
  - [17.3 Findings](#173-findings)
  - [17.4 Piano di lavoro](#174-piano-di-lavoro-in-ordine-di-esecuzione)
  - [17.5 Traiettoria](#175-traiettoria-delle-percentuali)
- [16° ciclo — Debito tecnico e Dashboard](#16°-ciclo--debito-tecnico-e-dashboard-19122026)
  - [16.1 Criticità verificate](#161-criticità-verificate-il-19122026)
  - [16.2 Piano di lavoro](#162-piano-di-lavoro-in-ordine-di-esecuzione)
  - [16.3 Traiettoria](#163-traiettoria-delle-percentuali)

## Stato attuale

**Release 5.1.0 — aggiornato al 21/12/2026.**

| Area | Stato |
|---|---|
| Sicurezza (Fase A) | Header di sicurezza, `/docs` chiuso in produzione, credenziali obbligatorie, `users.json` fail-closed, revoca sessioni con `auth_version`, rate limit IP+username con proxy fidati, CSRF. |
| UI e flussi progetto (Fasi B–C) | Autosave e errori progetto distinti (404 vs errore reale, Riprova/backoff), dialoghi e menu accessibili, gestione utenti completa. |
| i18n ed errori (Fase D) | UI e documentazione IT/EN, errori strutturati `{detail, message, code, params}` tradotti dal frontend. |
| Contratto e worker (Fase E) | `/api/meta` unico per la UI, whitelist condivise, worker diviso in moduli piccoli, cache risultati LRU con budget, quote (507), pulizia TTL periodica, health con worker/coda/disco. |
| Documentazione (Fase F, 17° e 22° ciclo) | Manuale utente, tutorial, architettura, API, deploy e `SECURITY.md` IT/EN con indici, diagrammi Mermaid, 22 screenshot (11 IT + 11 EN) e schema del workspace SVG; verifiche automatiche in `backend/tests/test_docs.py`. |
| Dashboard (16° ciclo) | Progetti recenti con preferiti, run in corso, azioni rapide, stato sistema compatto e sezione **monitoraggio risorse** (CPU core/totale multi-CPU, RAM, GPU, disco); riquadro iniziale grande senza progetti; endpoint `/api/cases/summary` e `/api/meta/resources`. La sezione compatta "Percorso rapido" è stata rimossa nel 21° ciclo. |
| Logo e controllo servizi (20°–22° ciclo) | Nuovo logo (server rack + monitor con streamlines CFD) in `Logo.tsx` e `docs/images/logo.svg`; pulsanti Riavvia/Arresta WebUI in Impostazioni (socket Docker, `WEBUI_CONTROL_ENABLED`) e script `./scripts/webui.sh`. |
| Debito tecnico (16° ciclo, Fasi A–C) | **Chiuso**: `routers/jobs/` diviso (tutti i file ≤ 400 righe), parità `fsutil`/costanti backend-worker, `ApiError` in tutte le rotte, log JSON + `request_id`, heartbeat WebSocket, pulizia TTL nel beat del worker, health con `writable`/`low_space`, e2e con Redis reale, `venv` nel worker, SQLite `webui.db` con fallback `case.json` (ADR), i18n in `en/*.ts`, `MeshSettingsForm` diviso in 3 sezioni. |
| CI | `lint`, `backend`, `worker` (copertura 92% su tutti i moduli), `frontend` (Node 22/24), `openfoam-integration` con OpenFOAM reale e annotazioni dei fallimenti, `e2e` con Redis reale + login/sessione/WebSocket, `docker`, `cfmesh-runtime`, audit dipendenze. |
| Fase 18 (20/12/2026) | **Completata e in CI**: navigazione fasi, `JobProgressCard`/`job_progress.py`, header risorse e job (`HeaderStatus`), scala geometria con backup; commit `02bab23`, hotfix contrasto `f84b247`. |
| Fase 19 (20/12/2026) | **Completata**: trasformazione geometria (`/transform`), dominio per asse e forme blockMesh (cilindro/condotto O-grid 5 blocchi), fix falso «In coda» del meshing, campi derivati e streamlines/contorni, ombre nel viewport, logo SVG, pannello Fisica a colonna singola. |
| Audit e pulizia (17° ciclo) | **Chiuso (20/12/2026)**: fasi A–E completate con 1 commit per fase e CI verde (più due hotfix CI); crash `geometryFiles` risolto, 16 finding chiusi, gate lint/format/mypy, lock e docs allineate. Resta solo D4 (verifica reale Docker/OpenFOAM/GPU), rimandata alla Fase G del 15° ciclo. |

**Completamento stimato: 99,5% complessivo, ~99,5% pronto multiutente**
(stime pesate del 17° ciclo, §17.5). Nessun P0/P1 di prodotto e sicurezza e'
aperto; resta la verifica reale su macchina con Docker/OpenFOAM/GPU (D4/Fase G).

> Nota: la verifica reale su macchina (D4, §17.4) non è stata eseguita in questa
> VM perché Docker, OpenFOAM, cfMesh, GPU e browser non sono disponibili.

## Cosa resta aperto

**Fase G — Verifica reale (97–98%)**, eseguibile solo su macchina vera:

1. ~~Job cfMesh reale su STL demo con `checkMesh` > 0 celle~~: fatto. Il job
   `cfmesh-runtime` esegue `cartesianMesh` + `checkMesh` dentro l'immagine
   worker su `main` (run verde sul commit `f16c8cc`). Resta la build
   `docker compose build` su PR (oggi il job `docker` gira solo su `main`).
2. `make check-real` su macchina con OpenFOAM: controlli verdi, report in
   `reports/`.
3. Matrice integrazione: cfMesh, wedge, 2D, LES/DES, interFoam, buoyant,
   rho*, pimple + MPI.
4. E2E autenticato in CI (login/logout, ruoli, condivisione, dialoghi, mobile,
   axe) e benchmark GPU misurato su hardware reale. Il solo login/sessione/
   WebSocket con Redis reale e' gia' coperto da `scripts/check_auth_ws.py`
   nel job `e2e` (Fase A8 del 16° ciclo).
5. Qualita' Python: mypy/pyright, `ruff format --check`, lock dipendenze.
6. Verifica del monitoraggio risorse su hardware reale (GPU NVIDIA/AMD, piu'
   package CPU, sensori hwmon/RAPL non presenti nella VM del ciclo).

Dettagli, file e test di accettazione sono nel §15.7 della Fase G (archivio [`ROADMAP-cycles-15.md`](docs/archive/ROADMAP-cycles-15.md)).

**17° ciclo — Audit, pulizia e documentazione (20/12/2026)**: **chiuso**.
Il crash del viewport (`geometryFiles`) e i 16 finding dell'audit (§17.3) sono
stati risolti nelle Fasi A–E (§17.4); l'esito è in §17.6. Resta solo D4
(verifica reale Docker/OpenFOAM/GPU), rimandata alla Fase G del 15° ciclo.

**16° ciclo — Debito tecnico (98%)**, Fasi A–C chiuse il 19/12/2026: restano
solo le voci di verifica reale elencate sopra e il dettaglio in §16.4.
Le idee Dashboard non ancora implementate sono elencate in §16.2.

## Archivio dei cicli

- [Cicli 1–10](docs/archive/ROADMAP-cycles-1-10.md) — design iniziale e fasi
  1–7, stato release 5.1.0, audit del 2026-12-11, port del branch, cicli 2°–10°
  (chiusura P0, ruoli e condivisione, UI, i18n).
- [Cicli 11–14](docs/archive/ROADMAP-cycles-11-14.md) — audit completo dell'11°
  ciclo, chiusura dei cinque P0 (12°), P1-1/P1-2 (13°), race `case.json` e
  indice metadati (14°).
- [Ciclo 15](docs/archive/ROADMAP-cycles-15.md) — audit completo del 18/12/2026
  e Fasi A–G: sicurezza/sessioni, persistenza UI, accessibilità, i18n, contratti;
  **Fase F — documentazione: completata (18/12/2026)**.

Altri archivi storici: [`docs/archive/AUDIT_PROMPTS.md`](docs/archive/AUDIT_PROMPTS.md)
(prompt di remediation del 2026-12-10, tutti chiusi o superati),
[`docs/archive/MESHING_FIXES.md`](docs/archive/MESHING_FIXES.md) (diario dei
bug di meshing, storico).

---

## 22° ciclo — Nuovo logo, documentazione, screenshot e diagrammi (21/12/2026)

**Stato: completato (21/12/2026).**

- **Logo**: nuovo componente SVG in `Logo.tsx` (server rack, flussi ciano-blu,
  monitor con streamlines colorate e simbolo ∇; `useId` per gli ID univoci),
  `docs/images/logo.svg` con ID statici e colori leggibili su chiaro/scuro,
  proporzioni 110:62 in README e manuali.
- **Documentazione**: revisione completa di README, manuali IT/EN, tutorial,
  architettura, API, deploy, `SECURITY.md`, CHANGELOG e ROADMAP: indici,
  link incrociati, accenti italiani corretti, nomi UI reali nella versione
  inglese, correzione delle informazioni obsolete (F1–F7 chiusi, `interFoam`,
  `cyclic` non offerto, formati da `/api/meta`, default forze da caso+STL,
  parità codici errore, `WEBUI_CONTROL_ENABLED`, `OPENFOAM_BASHRC`).
- **Screenshot**: 11 immagini IT e 11 EN catturate dall'interfaccia reale
  (tema chiaro, caso demo con dati sintetici non OpenFOAM) in
  `docs/images/it/` e `docs/images/en/`; rimosse le vecchie immagini piatte
  in `docs/images/`.
- **Diagrammi**: `docs/images/diagrams/workspace.svg` (schema del workspace con
  topbar, albero passi, viewport, pannello proprietà e legenda) e diagrammi
  Mermaid in README/TUTORIAL (flusso di lavoro), ARCHITECTURE (deploy, sequenza
  job/WebSocket, stati job), API (WebSocket) e DEPLOY (architettura di deploy).
- **Verifica in VM**: `pytest backend/tests` (inclusi `test_docs.py` e
  `test_error_codes.py`), `ruff check`/`format --check`, typecheck, lint, test e
  build frontend, rendering di `workspace.svg` controllato con Chromium;
  Docker/OpenFOAM/GPU reali non disponibili in questa VM.

## 17° ciclo — Audit, pulizia e documentazione (20/12/2026)

Audit statico completo di `backend/app`, `worker`, `frontend/src`, `scripts`,
`.github` e documentazione, richiesto dopo il crash del viewport. Obiettivo:
trovare bug, inefficienze, parti scollegate o ridondanti, codice senza
consumatori, e allineare la documentazione al codice reale.

### 17.1 Esito immediato — crash `geometryFiles` (20/12/2026)

**Sintomo:** dopo l'upload di un file il viewport diventava nero e compariva
`can't access property "some", D.data.files is undefined`.

**Causa:** `ProjectViewport` e `ProjectLayout` condividono la query key
`['geometryFiles', projectId]`. `ProjectLayout` memorizzava l'array restituito
da `filesApi.listFolder`-like, mentre `ProjectViewport` leggeva `data.files`
(l'oggetto `{files}` di `filesApi.list`): la cache conteneva un array e il
componente tentava `data.files.some(...)`.

**Fix applicato (in locale, non ancora committato all'inizio dell'audit):**

| File | Modifica |
|---|---|
| `frontend/src/api/files.ts` | Nuovo helper `filesApi.listFolder(caseId, prefix)` che restituisce sempre `{path,size}[]` (legge `res.files`, `?? []`). |
| `frontend/src/components/viewport/ProjectViewport.tsx` | Usa `listFolder`; guard `Array.isArray(data)` prima di `.some`. |
| `frontend/src/components/layout/ProjectLayout.tsx` | Usa `listFolder`; guard `Array.isArray`. |
| `frontend/src/hooks/useProjectPersistence.ts` | Usa `listFolder` per la stessa query. |
| `frontend/src/__tests__/ProjectViewport.test.tsx` | Mock aggiornato; test di regressione con cache `['geometryFiles','c1']` pre-popolata come array. |
| `frontend/src/__tests__/useProjectPersistence.test.ts` | Mock di `@/api/client` con `get`/`put` (`vi.hoisted`). |

**Verifica in questa VM:** `npm run typecheck` 0 errori, `npm run lint` 0 errori
(5 warning `exhaustive-deps` preesistenti), `npx vitest run ProjectViewport
useProjectPersistence Layout Geometry` = 53/53 passati. Non verificato: upload
nel browser reale (Chromium/Playwright e Docker assenti nella VM).

### 17.2 Metodo e misure

| Controllo | Esito |
|---|---|
| Revisione statica | Backend (`routers/`, `models.py`, `foam_templates/`, `results_service.py`, `security.py`, `db.py`), worker (pipeline, task, lock), frontend (api, hooks, store, feature, i18n), script e docs |
| `pytest backend/tests` | 380 passati, 5 saltati (baseline pre-fix) |
| `pytest worker/tests` | 141 passati, 1 saltato |
| `ruff check backend worker` | 0 errori |
| Frontend | typecheck e lint 0 errori; 53 test mirati dei file toccati; suite completa non rieseguita in questa VM |
| Ricerca codice morto | import/export inutilizzati, store, API definite e mai chiamate, endpoint senza consumatore UI |
| Non eseguibile qui | Docker, OpenFOAM reale, cfMesh, GPU, browser, Redis reale |

### 17.3 Findings

#### P1 — Bug funzionali da correggere

| ID | Evidenza | Problema | Rimedio proposto |
|---|---|---|---|
| F1 | `frontend/src/components/viewport/ResultsScene.tsx` | `queryKey: ['res-fields', caseId, t]` usa la funzione di traduzione `t` invece di `time`: al cambio del passo temporale i min/max dei campi restano quelli del primo tempo (cache hit sulla chiave sbagliata); la chiave cambia anche solo cambiando lingua. | Usare `['res-fields', caseId, time]`, come le altre query del file; test che cambia `timeIndex` e verifica la nuova chiamata. |
| F2 | `frontend/src/components/layout/ShareDialog.tsx` + `backend/app/routers/users.py` | Un proprietario non admin vede il pulsante Condividi, ma `GET /api/users/` richiede admin: la lista utenti risponde 403 e la condivisione non e' possibile per un utente normale. | Endpoint dedicato per la directory utenti (solo `username`/`role`, utenti attivi) accessibile a chi puo' condividere, oppure `GET /api/users/` con vista ridotta per non admin; test 200 per owner non admin e 403 per estranei. |
| F3 | `GeometryUpload.tsx`, `backend/app/config.py` | La UI dichiara e accetta anche `.step`/`.stp` (`ACCEPTED_FORMATS`, testo «STL, OBJ, STEP, VTK»), il backend ammette `.stl,.obj,.vtk,.vtp`; anteprima, rinomina e analisi geometrica gestiscono solo `.stl`. Un upload STEP/OBJ/VTK viene accettato ma non integrato nel flusso. | Allineare formati e testo a `ALLOWED_GEOMETRY_EXTENSIONS` (letto da `/api/meta`); per OBJ/VTK/VTP dichiarare il solo upload senza analisi oppure limitare la geometria a STL finche' non c'e' un parser; test sui formati. |
| F4 | `BCSelector.tsx`, `BCEditDialog.tsx`, `lib/configMapping.ts` | `cyclic` compare tra i tipi di boundary condition, ma il salvataggio lo rifiuta con «non ancora supportato» (serve `neighbourPatch`). Le liste dei tipi in `BCSelector` e `BCEditDialog` non coincidono. | Rimuovere `cyclic` dalla UI finche' non e' configurabile la coppia di patch, oppure aggiungere la selezione `neighbourPatch`; unificare l'elenco in un solo modulo; test di mapping. |
| F5 | `lib/solvers.ts`, `configMapping.ts`, `backend/app/models.py`, `foam_templates/` | `interFoam` e' in `SOLVERS` e nella whitelist, il backend genera `alpha.water`/`setFieldsDict`, ma `getRecommendedSolver` non lo restituisce, non esiste UI per multifase (`rho2`, `nu2`, `surface_tension`, `initial_alpha`) e `mapPhysicsConfig` non invia quei quattro campi: il caso bifase si perde i parametri al salvataggio. | Sezione Fisica dedicata a `interFoam` con i 4 campi mappati e test di round-trip `config -> /config -> config`, oppure togliere `interFoam` da UI/whitelist e documentarlo come non esposto. |
| F6 | `features/simulation/ForcesCard.tsx`, `backend/app/routers/jobs/export.py` | `ForcesCard` parte da area=1, rho=1.225, chord=1 (comunicati come «dal caso») e rifà polling ogni 10 s anche a scheda nascosta; `GET /forces` usa area/chord=1 se non passati; il report PDF usa area=1, chord=1 fissi. I valori del caso sono usati solo per velocity/rho. | Derivare area/corda/rho dalla geometria e dalla configurazione del caso, usarli anche nell'export PDF; usare `pollWhileVisible`; aggiornare la documentazione API sui default reali. |
| F7 | `frontend/src/lib/apiErrors.ts` | Solo ~20 codici errore sono tradotti; ~20 codici emessi dal backend (`case.busy`, `case.exists`, `case.max_reached`, `config.missing`, `config.readonly`, `file.invalid`, `file.readonly`, `file.unreadable`, `geometry.extension`, `geometry.invalid`, `geometry.not_found`, `job.rate_limited`, `log.not_found`, `forces.invalid_reference`, `run.not_found`, `run.running`, `run.archive_unreadable`, `template.invalid`, `path.invalid`, `results.*`, …) mancano: in inglese resta il `detail` italiano. | Completare `ERROR_MESSAGES` e aggiungere un test di parità che confronti i codici backend (`errors.py` + `ApiError`) con le chiavi del frontend. |

#### P2 — Collegamenti mancanti, ridondanze e inefficienze

| ID | Evidenza | Problema / proposta |
|---|---|---|
| F8 | `backend/app/routers/meta.py`, `lib/solvers.ts`, `GeometryUpload.tsx` | `GET /api/meta` (solver, estensioni, comandi terminale) non viene mai chiamato dal frontend: il contratto e' duplicato a mano in `SOLVERS`, `configMapping`, `GeometryUpload`. Usarlo come sorgente unica con fallback locale, o rimuovere l'endpoint se resta documentale. |
| F9 | Backend senza consumatore UI | Endpoint raggiungibili via API ma senza UI: `GET /api/cases/{id}/geometry`, `POST /api/cases/{id}/geometry/repair`, `POST /api/cases/{id}/domain-suggestion`, `GET /api/cases/{id}/patches`, `POST /api/validation/{id}/validate`, `GET /api/jobs/case/{id}/export/{kind}.csv`, `GET /api/jobs/case/{id}/report`, `/api/terminal/*`. Anche `projectsApi.validate` e `runsApi.report` sono definiti e mai chiamati. Decidere per ognuno: collegare alla UI, marcare come API-only nella documentazione, o rimuovere (insieme ai test). Verificare che la riparazione da endpoint diretto rispetti il lock del caso. |
| F10 | `features/mesh/RefinementSection.tsx`, `types/mesh.ts`, `lib/configMapping.ts` | `MeshSettings.volumeRefinement` non ha un controllo nella UI (resta al default e viene inviato come `refinement_levels`); i controlli di raffinamento sono modificabili per tutti i mesher, anche se `blockMesh` ignora superficie/layer e `cfMesh` usa `max_cell_size` e box/distanze. Mostrare solo i campi pertinenti al mesher scelto (e `volumeRefinement` per snappyHexMesh). |
| F11 | `hooks/useCaseEvents.ts`, `LogViewer.tsx`, `ForcesCard.tsx`, `SystemStatusCard.tsx` | `ws?.send({type:'pong'})` e' dentro l'updater di `setState` (effetto collaterale in updater, doppio invio in StrictMode); l'effect non ha `t` nelle dipendenze (messaggi di chiusura non aggiornati al cambio lingua); `LogViewer` rifà polling ogni 5 s/4 s e `ForcesCard` ogni 10 s senza sospendere a scheda nascosta; `SystemStatusCard` usa un timer proprio invece di `pollWhileVisible`. |
| F12 | Codice morto/duplicato frontend | `components/panels/LogConsole.tsx` e' importato solo dal proprio test; membri mai usati di `stores/projectStore.ts` (`projects`, `isLoading`, `error`, `setProjects`, `setLoading`, `setError`) e `stores/uiStore.ts` (`activePanel`, `setActivePanel`); `Health` duplicato in `SettingsPage.tsx` e `DashboardPanels.tsx`; `docsUrl` definito in `Topbar.tsx` e importato da `DashboardPanels.tsx` (spostare in `lib/`); 82 occorrenze di `any` nel frontend. |
| F13 | Accessibilita' e i18n | `FilesPage.tsx`: `aria-label="Elenco file"` fisso in italiano e download costruito da `filesApi.downloadUrl` senza codificare i segmenti del percorso (nomi con spazi/caratteri speciali); `App.tsx` «Caricamento…» non tradotto; `Dialog.tsx` etichetta predefinita italiana; pulsanti icona senza `aria-label` in `RunsTable`, `RefinementSection`, `FilesPage`, `Topbar`; nomi materiali in `MaterialSelector` e `AERO_ASSUMPTIONS`/`advice` in `lib/aeroEstimates.ts` solo in italiano. |
| F14 | Duplicazioni backend/worker | Pulizia TTL presente due volte (`routers/cases.py::cleanup_old_cases` per l'admin e `worker/tasks.py::cleanup_old_cases` per il beat): l'API potrebbe accodare il task del worker invece di duplicare la logica; logica delle patch disponibili duplicata tra `CaseConfig` e frontend; `worker/{run_pipeline,mesh_pipeline,postprocessing,terminal}.py` importano `tasks as _t` (accoppiamento circolare); `fsutil.py` e `constants.py` restano copie con test di parita' (accettabile finche' le immagini sono separate, ma da dichiarare nel README sviluppatore). |
| F15 | `backend/app/foam_templates` vs docs, `frontend/src/api/client.ts` | Commento di `client.ts` cita Vite su `:3000` mentre `vite.config.ts` usa `5173`; `.env.example` elenca `CASE_ROOT` che non e' una impostazione di `Settings` (solo worker in compose, derivato da `DATA_ROOT`). Correggere commento e commento `.env.example`. |
| F16 | Documentazione (corretta in questo ciclo) | Divergenze trovate e risolte: cookie di sessione reale `ofweb_session` (era `ofw_session` in API/ARCHITECTURE IT/EN); `/api/auth/mode.store` reale `redis` o `memory` (era `local`); sezione «Persistenza dello stato» duplicata in ARCHITECTURE IT/EN; il manuale negava selezioni nominate/raffinamenti dal viewport (esistono `NamedSelectionsCard`, pick nel viewport e `refinementSelections`); il manuale diceva che i template non precompilano BC e mesh (li precompilano); `interFoam` e formati geometria descritti come completi; default forze e export PDF non allineati; elenco codici errore incompleto; refuso «configuara»; archivio cicli 1–14 -> 1–15. |

### 17.4 Piano di lavoro (in ordine di esecuzione)

Ogni voce si chiude solo con il test di accettazione indicato. Le fasi A–D
richiedono solo la VM; le verifiche reali restano nella Fase G del 15° ciclo.

**Stato: Fasi A–E completate il 20/12/2026**, una per commit (`c58b18e`,
`0b1e117`, `d5ec87b`, `6cb56d3`, commit di chiusura E) con CI verde prima e
dopo ogni commit; hotfix CI `937f0a1` (GLTF/STL senza camera) e `c1acb44`
(test pulizia accodata). D4 non eseguita (VM senza Docker/OpenFOAM/GPU/browser)
e rimandata alla Fase G del 15° ciclo.

#### Fase A — Bug P1 (1–2 giorni)

**Stato: completata (20/12/2026).**

| # | Task | File | Test di accettazione |
|---|---|---|---|
| A1 | F1: chiave `res-fields` con `time` | `ResultsScene.tsx`, test risultati | vitest: cambio `timeIndex` -> nuova chiamata `resultsApi.fields` con il nuovo tempo e min/max aggiornati |
| A2 | F2: condivisione per owner non admin | `routers/users.py` o nuovo endpoint directory, `ShareDialog.tsx`, `api/users.ts` | pytest: owner non admin ottiene la lista utenti (solo campi pubblici); estraneo 403; vitest: dialog senza errore 403 |
| A3 | F3: formati geometria coerenti | `GeometryUpload.tsx`, `api/meta.ts` (nuovo), `config.py` | vitest: `accept` e testo derivano dalle estensioni ammesse; pytest: upload `.step` rifiutato con `geometry.extension` |
| A4 | F4: `cyclic` rimosso o supportato | `BCSelector.tsx`, `BCEditDialog.tsx`, `configMapping.ts` | vitest: nessun tipo offerto che il mapping rifiuta; test mapping `cyclic` |
| A5 | F5: `interFoam` completo o nascosto | `SolverRecommendation.tsx`, `PhysicsPage.tsx`, `configMapping.ts`, `wizardStore.ts` | vitest: round-trip dei 4 campi multifase; pytest: config accettata e dizionari generati |
| A6 | F6: riferimenti forze coerenti + polling | `ForcesCard.tsx`, `routers/jobs/export.py`, `report_pdf.py` | vitest: default da caso e `pollWhileVisible`; pytest: `/forces` e PDF usano i riferimenti del caso |
| A7 | F7: traduzione di tutti i codici errore | `lib/apiErrors.ts`, nuovo test parita' con `backend/app/errors.py` | pytest/vitest: ogni codice backend ha una voce IT/EN |

#### Fase B — Contratti e funzioni scollegate (2–3 giorni)

**Stato: completata (20/12/2026).**

| # | Task | File | Test di accettazione |
|---|---|---|---|
| B1 | F8: `/api/meta` sorgente unica per solver/estensioni/comandi | `api/meta.ts`, `lib/solvers.ts`, `GeometryUpload.tsx` | vitest con risposta `/meta`; fallback locale se la richiesta fallisce |
| B2 | F9: decisione per ogni endpoint senza UI (collegare/documentare/rimuovere) e per `projectsApi.validate`/`runsApi.report` | `docs/*/API.md`, `frontend/src/api/*`, router coinvolti | test_docs aggiornato; nessuna rotta orfana non dichiarata; test rimossi insieme al codice rimosso |
| B3 | F10: form mesh per mesher + `volumeRefinement` esposto | `RefinementSection.tsx`, `MeshTypeSection.tsx`, `MeshSettingsForm.tsx` | vitest: campi visibili solo per il mesher attivo; config inviata corretta |
| B4 | F11: WebSocket e polling | `useCaseEvents.ts`, `LogViewer.tsx`, `ForcesCard.tsx`, `SystemStatusCard.tsx` | vitest: pong inviato una volta fuori dall'updater; polling sospeso con pagina nascosta |
| B5 | F13: a11y/i18n e download con path codificati | `FilesPage.tsx`, `RunsTable.tsx`, `RefinementSection.tsx`, `Topbar.tsx`, `App.tsx`, `Dialog.tsx`, `MaterialSelector.tsx`, `aeroEstimates.ts` | vitest: `aria-label` tradotti, nessun testo italiano fisso in EN; download URL con `%20` |
| B6 | Fade dell'`any`: tipi per le risposte aperte | file indicati dal lint/tsc con `any` | `tsc --noEmit` senza nuovi `any`; conteggio `any` in calo |

#### Fase C — Pulizia e duplicazioni (1–2 giorni)

**Stato: completata (20/12/2026).**

| # | Task | File | Test di accettazione |
|---|---|---|---|
| C1 | F12: rimuovere `LogConsole` (o usarlo), membri store morti, `Health` unico, `docsUrl` in `lib/` | `components/panels/LogConsole.tsx`, `stores/*`, `lib/health.ts`, `lib/docs.ts` | vitest invariati; grep dei membri = 0 |
| C2 | F14: pulizia TTL unica (API accoda il task del worker) | `routers/cases.py`, `worker/tasks.py` | pytest: endpoint admin accoda il task; test del worker restano verdi |
| C3 | F14: spezzare l'import circolare `import tasks as _t` | `worker/run_pipeline.py`, `mesh_pipeline.py`, `postprocessing.py`, `terminal.py` | test worker invariati; nessun import circolare (test AST) |
| C4 | F14: patch disponibili in un solo posto (contratto `/api/meta` o endpoint) | `CaseConfig`, frontend | test di parita' backend/frontend |
| C5 | F15: commenti port Vite e `CASE_ROOT` | `api/client.ts`, `.env.example` | test_docs/grep |

#### Fase D — Prestazioni e qualita' (0,5–1 giorno)

**Stato: completata (20/12/2026), D4 rimandata alla Fase G del 15° ciclo.**
D2: `ruff format --check` su tutto backend/worker e `mypy` sui moduli core
(`constants`, `errors`, `fsutil`, `case_lock`, `file_locking`) nel job `lint`.
D3: `numpy>=2.5.5,<2.6` e `trimesh==4.4.9` allineati; lock dei pin diretti in
`backend/requirements.lock` e `worker/requirements.lock` usati dai Dockerfile.

| # | Task | File | Test di accettazione |
|---|---|---|---|
| D1 | Richieste ridondanti: verifica debounce dashboard, cache query condivise, `staleTime` coerenti | `Dashboard.tsx`, `hooks/` | vitest sui hook; nessuna richiesta per tasto |
| D2 | Typecheck Python (`mypy` o `pyright`) e `ruff format --check` come gate CI | `backend`, `worker`, `.github/workflows/ci.yml` | job lint verde |
| D3 | Lock dipendenze (pip-compile/uv) e versioni allineate tra backend e worker | `requirements*.txt` | build riproducibile; test parita' versioni |
| D4 | Verifica reale su macchina con Docker/OpenFOAM (prosegue Fase G del 15° ciclo) | — | `make check-real` + cfMesh/GPU come da §15.7 |

#### Fase E — Documentazione e verifica automatica (0,5–1 giorno)

**Stato: completata (20/12/2026).**

| # | Task | File | Test di accettazione |
|---|---|---|---|
| E1 | Manuale, tutorial, architettura, API e deploy IT/EN completi e coerenti col codice | `docs/it/*.md`, `docs/en/*.md`, `README.md`, `SECURITY.md` | `pytest backend/tests/test_docs.py` verde |
| E2 | `test_docs.py`: nuovi controlli su nomi cookie/store, assenza di sezioni duplicate, codici errore documentati, `17.` in ROADMAP | `backend/tests/test_docs.py` | pytest test_docs verde |
| E3 | CHANGELOG e ROADMAP aggiornati (17° ciclo, archivio 15°) | `CHANGELOG.md`, `ROADMAP.md`, `docs/archive/ROADMAP-cycles-15.md` | ROADMAP < 60 KB e link archivio validi |

### 17.5 Traiettoria delle percentuali

| Dopo | Complessivo | Pronto multiutente | Motivo |
|---|---:|---:|---|
| **oggi** | **98%** | ~98% | 16° ciclo chiuso, crash `geometryFiles` risolto, documentazione completa; aperti i finding del 17° ciclo |
| Fase A | 98,7% | ~99% | bug P1 chiusi, contratti e UX coerenti |
| Fasi B–C | 99,3% | ~99,5% | contratti unificati, codice morto e duplicazioni rimosse |
| Fasi D–E chiuse | 99,5% | ~99,5% | gate lint/format/mypy, lock e versioni allineate, docs e test_docs aggiornati |
| Fase G (D4) | 100% (stimato) | ~99,5% | resta solo la verifica reale Docker/OpenFOAM/GPU/e2e |

Le percentuali restano stime pesate: il motore CFD, la sicurezza e la UI sono
completi; cio' che manca e' la verifica su macchina reale (D4/Fase G).

### 17.6 Esito del 17° ciclo (20/12/2026)

- **Fasi A–E chiuse**, un commit per fase: `c58b18e` (A: bug P1, formati
  geometria, forze/PDF, errori IT/EN), `0b1e117` (B: `/api/meta`, endpoint
  API-only, form mesh per mesher, WebSocket/polling, a11y, 0 `any`),
  `d5ec87b` (C: pulizia, TTL unico nel worker, niente import circolari,
  `patch_rules`), `6cb56d3` (D: query condivise, gate ruff format/mypy, lock e
  versioni allineate) e il commit di chiusura E (docs IT/EN, test_docs,
  CHANGELOG e questa sezione). Hotfix CI: `937f0a1` (viewer GLTF/STL senza
  camera) e `c1acb44` (test pulizia accodata).
- **Verifiche locali**: backend `pytest tests` 391 passati / 5 saltati (i test
  di integrazione reali richiedono OpenFOAM), worker 145 passati / 1 saltato,
  frontend 54 file e 423 test vitest, typecheck e lint senza errori; `ruff
  check`, `ruff format --check` e `mypy` (moduli core) verdi.
- **CI**: run verdi sui commit A, B (dopo hotfix), C (dopo hotfix) e D; la CI
  esegue anche `openfoam-integration`, `e2e`, `docker` e `cfmesh-runtime`.
- **Resta aperto**: D4 (verifica reale su macchina con Docker/OpenFOAM, cfMesh,
  GPU, browser), non eseguibile in questa VM e rimandata alla Fase G del 15°
  ciclo; D3 usa lock dei pin diretti (non un lock transitivo completo
  generato con pip-compile/uv); D2 typecheck mypy è incrementale sui moduli
  core, non ancora su tutto il codice Python.

---

## 16° ciclo — Debito tecnico e Dashboard (19/12/2026)

Chiusi i P0/P1 di prodotto, questo ciclo attacca il debito tecnico trovato
nella verifica del 19/12/2026 e completa la Dashboard. La Fase G del 15° ciclo
(verifica su macchina vera) resta aperta.

### 16.1 Criticità verificate (19/12/2026)

| # | Criticità | Verifica sul codice | Priorità |
|---|---|---|---|
| 1 | `jobs.py` monolitico | `backend/app/routers/jobs.py`: 1328 righe, 47 KB; job, run, export, log, WebSocket e risultati nello stesso file | Alta |
| 2 | Duplicazione backend/worker | `fsutil.py` duplicato (dichiarato in testa), costanti solver/terminale e parsing residui ripetuti; il worker non importa `app` | Alta |
| 3 | i18n monolitico | `frontend/src/i18n/index.ts`: 614 righe, un solo dizionario EN | Media |
| 4 | Nessun database relazionale | Nessun SQLite/PostgreSQL: `case.json`, `users.json`, Redis e indice metadati Redis | Alta |
| 5 | `foam_templates` grande | `dicts.py` 32 KB (13 KB `fields.py`): il pacchetto è già diviso in 4 file | Bassa |
| 6 | Gestione errori inconsistente | `errors.py` c’è, ma molte rotte usano `HTTPException` con testo e `infer_code` deduce il codice dal prefisso | Media |
| 7 | Immagine worker | `ubuntu:26.04` (è una LTS, il punto «non LTS» non risulta corretto) e `pip3 --break-system-packages` per PEP 668 | Bassa |
| 8 | Healthcheck volume | Compose controlla Redis/API/worker, non che il volume `cases` sia scrivibile e con spazio libero | Bassa |
| 9 | WebSocket senza heartbeat strutturato | `case_ws` rileva la disconnessione con `receive_text` a ogni giro, ma non invia ping/pong periodici | Bassa |
| 10 | Cleanup scheduler nell’API | `main.py`: pulizia all’avvio e timer asyncio periodico dentro l’API | Bassa |
| 11 | Test e2e senza Redis reale | Job `e2e` in CI: backend con `REDIS_URL=redis://127.0.0.1:6399/0` e nessun servizio Redis | Bassa |
| 12 | `MeshSettingsForm` troppo grande | `frontend/src/features/mesh/MeshSettingsForm.tsx`: 475 righe | Bassa |
| 13 | Logging non strutturato | `logging.basicConfig` testuale, f-string, nessun request id né JSON | Media |

### 16.2 Piano di lavoro (in ordine di esecuzione)

#### Fase A — Backend, worker e osservabilità · stima 4–6 giorni → 95,5%

**Stato: completata (19/12/2026).**

| # | Task | File | Test di accettazione |
|---|---|---|---|
| A1 | Split `jobs.py` in `routers/jobs/` (`runs.py`, `logs.py`, `export.py`, `results.py`, `ws.py`, `__init__.py` che ri-esporta le funzioni usate da casi/test) | `backend/app/routers/jobs.py` → pacchetto | pytest `test_jobs.py` verde senza modifiche; nessun file > ~400 righe |
| A2 | Codice condiviso backend/worker: `fsutil`, costanti (solver, comandi terminale, residui) in un package montato in entrambe le immagini (o copia con test di parità automatico nel job worker) | `backend/app/fsutil.py`, `worker/fsutil.py`, `constants.py` | test parity: stessi contenuti/hash; worker test verdi |
| A3 | Errori strutturati ovunque: usare `ApiError(code, message)` in tutte le rotte; `infer_code` resta solo come fallback di compatibilità | `routers/*`, `errors.py` | pytest: ogni rotta d’errore espone `code` stabile; test IT/EN invariati |
| A4 | Logging strutturato: formatter JSON opzionale (`LOG_FORMAT=json`), middleware con `request_id`, campi `case_id`/`job_id` nel worker, nessun segreto nei log | `main.py`, `logs.py`, `worker/` | pytest: riga di log JSON con request_id; log testuale resta il default |
| A5 | WebSocket con heartbeat: ping applicativo ogni 20 s, chiusura se manca pong/attività, riconnessione lato client; commento e test con timer finti | `routers/jobs/ws.py`, `useCaseEvents.ts` | pytest/vitest: socket inattiva chiusa, socket attiva resta; client riprova con backoff |
| A6 | Pulizia TTL fuori dall’API: task Celery beat o beat del worker; l’API mantiene solo la riconciliazione all’avvio | `celery_app.py`, `worker/tasks.py`, `main.py` | pytest: task periodico registrato ed eseguito; nessun timer asyncio nell’API |
| A7 | Healthcheck volume: verifica scrittura/lettura su `DATA_ROOT` + soglia spazio libero in `/api/health` (già presente `disk`, aggiungere `writable` e `low_space`) | `main.py`, `config.py`, `docker-compose.yml` | pytest: volume non scrivibile → health degradato; compose healthcheck invariato |
| A8 | E2E con Redis reale: servizio Redis in CI, backend con `REDIS_URL` vero, login/logout, WebSocket e sessione; il job pubblico con `AUTH_MODE=off` resta | `.github/workflows/ci.yml`, `frontend/e2e/` | job `e2e` verde con Redis; test login + evento live |
| A9 | Immagine worker: Python in venv (o base con PEP 668 gestito) senza `--break-system-packages`; policy base Ubuntu LTS (26.04 è LTS) con digest fissato | `worker/Dockerfile`, `worker/Dockerfile.gpu` | build worker verde; `grep --break-system-packages` = 0 |

#### Fase B — Database relazionale (decisione e primo passo) · stima 3–5 giorni → 97%

**Stato: completata (19/12/2026).**

| # | Task | File | Test di accettazione |
|---|---|---|---|
| B1 | ADR: SQLite per metadati casi/run e indice job (single host), PostgreSQL solo se serve multi-istanza; Redis resta per coda, lock e Pub/Sub | `docs/it/ARCHITECTURE.md` | decisione scritta con costi e rollback |
| B2 | Schema e repository: tabelle `cases`, `runs`, `job_index`; import idempotente da `case.json` e scrittura duale con fallback su file se DB assente | `backend/app/db.py`, `routers/cases.py`, `routers/jobs` | pytest: migrazione due volte non duplica; DB assente → comportamento attuale; test esistenti verdi |
| B3 | Query lista/riepilogo e storico run dal DB (niente scansione directory); test di concorrenza con lock per caso | `routers/cases.py`, `routers/jobs/runs.py` | pytest: lista e summary non leggono N file; test concorrenti verdi |

#### Fase C — Frontend e documentazione · stima 2–3 giorni → 98%

**Stato: completata (19/12/2026).**

| # | Task | File | Test di accettazione |
|---|---|---|---|
| C1 | i18n modulare: `i18n/en/{common,dashboard,project,mesh,simulation,results,settings}.ts` con `EN` aggregato; API `t()` invariata | `frontend/src/i18n/` | `i18n.test.ts` verde; nessuna chiave duplicata o mancante |
| C2 | `MeshSettingsForm` diviso in sotto-componenti (dimensione globale, raffinamenti, strati limite, stime) sotto ~250 righe ciascuno | `frontend/src/features/mesh/` | vitest esistenti verdi, nessuna modifica di comportamento |
| C3 | Documentazione: API `/cases/summary`, ARCHITECTURE (DB, heartbeat, cleanup worker, log JSON), DEPLOY (healthcheck volume, Redis e2e), CHANGELOG 16° ciclo | `docs/it|en/API.md`, `ARCHITECTURE.md`, `DEPLOY.md`, `CHANGELOG.md` | `pytest tests/test_docs.py` verde; grep endpoint e variabili |

#### Idee Dashboard da valutare (dal confronto con Flow360, SimScale, csauto)

* Intestazione con contatori (progetti, run in corso, concluse, fallite) come in csauto.
* Pannello «errori recenti» e coda code/log delle ultime run (csauto, SimScale Job Status).
* Risorse in coda e divergenze/errori evidenziati (Flow360 Pending resources).
* Barra uso spazio del volume e quota per progetto (Flow360 storage usage).
* «Parti da un esempio»: creazione rapida da template o STL `examples/cubo.stl` (Flow360 Start with example).
* Confronto run/DOE in tabella con colonne configurabili (csauto) e viste salvate.

### 16.3 Traiettoria delle percentuali

| Dopo | Complessivo | Pronto multiutente | Motivo |
|---|---:|---:|---|
| **oggi** | **94%** | ~96% | 15° ciclo A–F chiuso; Fase G aperta; debito tecnico del 16° ciclo aperto |
| Fase A | 95,5% | ~97% | backend diviso, condiviso, errori/log/WS/heartbeat, e2e con Redis |
| Fase B | 97% | ~98% | metadati relazionali con fallback |
| Fase C | 98% | ~98% | i18n e form divisi, documentazione allineata |

**Stato al 19/12/2026:** Dashboard del 16° ciclo completata (recenti/preferiti,
run in corso, azioni rapide, stato sistema, onboarding, monitoraggio risorse);
**Fasi A, B e C completate → 98% complessivo, ~98% pronto multiutente.** Resta
aperta solo la Fase G del 15° ciclo (verifica su macchina vera) e la verifica
reale del monitoraggio risorse.

### 16.4 Esito del 16° ciclo (19/12/2026)

* **Monitoraggio risorse:** `backend/app/resources.py` e
  `GET /api/meta/resources` (autenticato come `/api/meta`); legge `/proc`,
  `/sys/class/hwmon`, `/sys/class/powercap` (RAPL), `nvidia-smi` e
  `/sys/class/drm` (AMD), disco con `shutil.disk_usage`; nessuna dipendenza
  nuova. Card `ResourceMonitorCard` nella Dashboard con CPU per core/package
  (multi-CPU), RAM, GPU (uso, VRAM, temperatura, potenza) e disco.
* **Fase A:** A1 `routers/jobs/` (`state`, `locks`, `reconcile`, `runs`,
  `logs`, `export`, `ws`); A2 test di parità AST `fsutil` e costanti in
  `worker/tests/test_parity.py`; A3 `ApiError` in tutte le rotte; A4
  `logging_config.py` (`LOG_FORMAT=json`, `X-Request-ID`) e formatter JSON nel
  worker; A5 heartbeat WS (`Heartbeat`, ping 20 s, timeout 60 s, chiusura
  4408) e `pong` nel client; A6 pulizia TTL nel beat del worker
  (`tasks.cleanup_old_cases`, worker `-B`); A7 health con `writable`/
  `low_space`/`degraded` e `MIN_FREE_MB`; A8 job e2e con servizio Redis reale
  e verifica login/sessione/WebSocket (`scripts/check_auth_ws.py`); A9 `venv`
  in `/opt/venv` nei Dockerfile worker senza `--break-system-packages`.
* **Fase B:** `backend/app/db.py` (SQLite `DATA_ROOT/webui.db`, tabelle
  `cases`, `runs`, `job_index`, dual write, import idempotente, fallback se
  assente; `DATABASE_ENABLED`/`DATABASE_PATH`); ADR in `ARCHITECTURE.md`;
  `GET /api/cases/summary` e lista casi dal DB.
* **Fase C:** C1 `i18n/en/{common,dashboard,project,mesh,simulation,results,settings}.ts`
  con `EN` aggregato; C2 `MeshSettingsForm` composto da `MeshTypeSection`,
  `RefinementSection`, `MeshDomainSection`; C3 API/ARCHITECTURE/DEPLOY/
  CHANGELOG/README/SECURITY aggiornati e verificati da `test_docs.py`.
* **Verificato in questa VM:** `pytest backend/tests` (379 passed, 5 skipped),
  `pytest worker/tests` (133 passed, 1 skipped), `ruff check backend worker`,
  typecheck frontend, `vite build`, test frontend mirati (Dashboard, i18n,
  useCaseEvents, MeshPage) e `test_docs.py`. **Non verificato:** Docker,
  OpenFOAM, GPU, browser e Redis reale (assenti nella VM); il job `e2e` con
  Redis e `check_auth_ws.py` girera' in CI.


## 21° ciclo — Logo, dashboard, risorse e avvio (21/12/2026)

**Stato: completato (21/12/2026).**

- **Logo**: nuovo SVG (server rack + monitor, streamlines CFD) in `Logo.tsx`,
  ingrandito nella Topbar (`w-20 h-11`), in `docs/images/logo.svg` e nei README.
- **Dashboard**: rimossa la sezione compatta "Percorso rapido".
- **Pannello Risorse**: fallback `thermal_zone*`, hwmon `power*_input` e RAPL
  da `/sys/devices/virtual/powercap`; chiavi `t:`/`p:` separate e somma dei
  soli package RAPL per evitare doppi conteggi.
- **Stato del sistema**: timeout ping worker Celery portato da 0.25 s a 1.0 s.
- **Avvio**: `--remove-orphans` in `setup.sh`, `webui.sh` e `Makefile`.

## 20° ciclo — Feedback meshing, BC nel viewport, controllo servizi (21/12/2026)

**Stato: completato (21/12/2026).**

- **Reset e decimali**: i campi di rotazione/spostamento geometria e il fattore di
  scala tornano a zero dopo il successo; helper unico `lib/decimal.ts` (virgola o
  punto, massimo 3 decimali) usato da trasformazioni e dominio.
- **Dominio mesh**: layout a righe per X/Y/Z con Min e Max affiancati e spessore
  Z in 2D; suggestione dominio arrotondata a interi (floor min, ceil max).
- **Leggenda XYZ**: `AxisGizmo` con `+` e `−` su ogni asse; clic per orientare la
  camera; usato in `ProjectViewport` e `ResultsScene`.
- **Meshing visibile**:
  - spinner e barra restano sulla fase Mesh (`meshJobStore` in localStorage per
    progetto, adozione del job `kind: mesh` attivo dallo storico);
  - `GET /api/jobs/{job_id}` restituisce `log_tail` (ultime 40 righe del log dello
    step) e `worker_online` (ping Celery solo se `queued`); la card mostra il log
    e avvisa se il worker non gira;
  - i job di sola mesh non sono più confusi con le run in `RunsPage`/`ProjectLayout`.
- **Crash Simulazione**: rimossa la `codeSplitting` manuale con `maxSize` da Vite
  che generava chunk circolari di echarts (`new p(20)` non era un costruttore).
- **Boundary conditions**: hover su card patch/tabella che evidenzia le facce nel
  viewport (`hoveredPatch` + `PatchHighlight`), clic che apre il dialog
  precompilato; sezione tipi/preset richiudibile.
- **Controllo servizi**: `POST /api/system/restart|stop` (admin, socket Docker,
  ordine worker→redis→api), pulsanti in Impostazioni con conferma per l'arresto,
  `scripts/webui.sh start|stop|restart|status|logs`, target Makefile, socket in
  `docker-compose.yml`, `WEBUI_CONTROL_ENABLED` in `.env.example`.
- **Documentazione**: `docs/images/logo.svg` nel README e nei manuali, manuali
  IT/EN e API IT/EN aggiornati, CHANGELOG e questa sezione.
- **Verifica in VM**: pytest backend, ruff, typecheck, lint, test frontend
  (inclusi nuovi test di reset/decimali, persistenza job mesh, hover BC, pulsanti
  sistema, dominio intero, log/worker) e build Vite; Docker/OpenFOAM reali non
  disponibili in questa VM.

## 19° ciclo — Geometria, forme dominio, risultati e viewport (20/12/2026)

**Stato: completato (20/12/2026).**

- **Geometria**: `POST /api/geometry/{id}/transform` (`{stl_file, translate, rotate}`,
  gradi attorno al centro bbox, rotazioni X→Y→Z, traslazione in metri, backup
  `.original/`, lock del caso) e card `GeometryTransformCard`; voci in `docs/it/API.md`
  e `docs/en/API.md`.
- **Dominio mesh**: input separati min/max per x, y, z; in 2D solo X/Y con spessore Z
  e una sola cella (`cells[2]=1` in mapping e dizionario). Forme predefinite
  `domain_shape` (`box`, `cylinder`, `duct_circular_inlet`) validate solo con
  blockMesh 3D, O-grid a 5 blocchi in `generate_shaped_block_mesh_dict` e test foamlib.
- **Meshing «In coda»**: `GET /api/jobs/{job_id}` espone `status` mappato e `kind`;
  `MeshPage` tratta `running`/`started`/`retry` come attivi, mostra preparazione
  finché il primo poll non arriva e termina il polling solo sugli stati finali.
- **Risultati**: campi derivati `p_total`, `vorticity`, alias `wall_heat_flux`;
  streamlines attive di default, superficie al 70% di opacità, etichette chiare dei
  campi (`lib/resultFields.ts`).
- **Viewport e UI**: ombre (Canvas `shadows`, luce direzionale, `ShadowFloor`),
  logo SVG del monitor con simbolo gradiente e streamlines, pannello Fisica a
  colonna singola con testi che non escono dai box.
- **Verifica in VM**: `pytest backend/tests` (410 passed, 5 skipped), test frontend
  (55 file, 438 test), typecheck, lint, build Vite e `ruff`; Docker/OpenFOAM/browser
  reali restano non disponibili in questa VM.

## 18° ciclo — Navigazione fasi, progressi e scala geometria (20/12/2026)

**Stato: completato (20/12/2026).**

- **Navigazione fasi**: passi del progetto precedente/successivo con bordi e
  contrasto leggibili anche da disabilitati; vista del workspace persistente.
- **Barre di avanzamento**: `JobProgressCard` con fasi e messaggi (`lib/jobProgress.ts`),
  `backend/app/job_progress.py` con `progress` e `started_at` nelle risposte job.
- **Header risorse e job**: `HeaderStatus.tsx` con CPU/RAM/disco e job attivi,
  polling 4 s con job in corso e 5 s senza.
- **Scala geometria**: `POST /api/geometry/{id}/scale` con `factor > 0`, backup
  `.original/` e misure aggiornate; card `GeometryScaleCard` in Geometria.
- **Verifica**: committato in `02bab23` (test in `test_geometry_router.py`,
  `test_job_progress.py`, `phase18UI.test.tsx`, `Layout.test.tsx`,
  `MeshPage.test.tsx`, `Simulation.test.tsx`), hotfix contrasto `f84b247`, CI verde.
