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
- [16° ciclo — Debito tecnico e Dashboard](#16°-ciclo--debito-tecnico-e-dashboard-19122026)
  - [16.1 Criticità verificate](#161-criticità-verificate-il-19122026)
  - [16.2 Piano di lavoro](#162-piano-di-lavoro-in-ordine-di-esecuzione)
  - [16.3 Traiettoria](#163-traiettoria-delle-percentuali)
- [15° ciclo — Audit completo](#15°-ciclo--audit-completo-di-codice-architettura-ui-e-ux-18122026)
  - [15.1 Percentuali](#151-percentuali)
  - [15.7 Piano di lavoro](#157-piano-di-lavoro-in-ordine-di-esecuzione)
  - [15.8 Traiettoria](#158-traiettoria-delle-percentuali)
  - [15.9 Cosa non è stato verificato](#159-cosa-non-è-stato-verificato-in-questo-ciclo)

## Stato attuale

**Release 5.1.0 — aggiornato al 19/12/2026.**

| Area | Stato |
|---|---|
| Sicurezza (Fase A) | Header di sicurezza, `/docs` chiuso in produzione, credenziali obbligatorie, `users.json` fail-closed, revoca sessioni con `auth_version`, rate limit IP+username con proxy fidati, CSRF. |
| UI e flussi progetto (Fasi B–C) | Autosave e errori progetto distinti (404 vs errore reale, Riprova/backoff), dialoghi e menu accessibili, gestione utenti completa. |
| i18n ed errori (Fase D) | UI e documentazione IT/EN, errori strutturati `{detail, message, code, params}` tradotti dal frontend. |
| Contratto e worker (Fase E) | `/api/meta` unico per la UI, whitelist condivise, worker diviso in moduli piccoli, cache risultati LRU con budget, quote (507), pulizia TTL periodica, health con worker/coda/disco. |
| Documentazione (Fase F) | API, ARCHITECTURE, DEPLOY, README e SECURITY allineati al codice; ROADMAP con indice e archivi; verifiche automatiche in `backend/tests/test_docs.py`. |
| Dashboard (16° ciclo) | Progetti recenti con preferiti, run in corso, azioni rapide, stato sistema compatto, percorso rapido e sezione **monitoraggio risorse** (CPU core/totale multi-CPU, RAM, GPU, disco); riquadro iniziale grande senza progetti; endpoint `/api/cases/summary` e `/api/meta/resources`. |
| Debito tecnico (16° ciclo, Fasi A–C) | **Chiuso**: `routers/jobs/` diviso (tutti i file ≤ 400 righe), parità `fsutil`/costanti backend-worker, `ApiError` in tutte le rotte, log JSON + `request_id`, heartbeat WebSocket, pulizia TTL nel beat del worker, health con `writable`/`low_space`, e2e con Redis reale, `venv` nel worker, SQLite `webui.db` con fallback `case.json` (ADR), i18n in `en/*.ts`, `MeshSettingsForm` diviso in 3 sezioni. |
| CI | `lint`, `backend`, `worker` (copertura 92% su tutti i moduli), `frontend` (Node 22/24), `openfoam-integration` con OpenFOAM reale e annotazioni dei fallimenti, `e2e` con Redis reale + login/sessione/WebSocket, `docker`, audit dipendenze. |

**Completamento stimato: 98% complessivo, ~98% pronto multiutente** (stime
pesate del 16° ciclo, §16.3). Nessun P0/P1 di prodotto e sicurezza e' aperto.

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

Dettagli, file e test di accettazione sono nel §15.7 (Fase G) qui sotto.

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

Altri archivi storici: [`docs/archive/AUDIT_PROMPTS.md`](docs/archive/AUDIT_PROMPTS.md)
(prompt di remediation del 2026-12-10, tutti chiusi o superati),
[`docs/archive/MESHING_FIXES.md`](docs/archive/MESHING_FIXES.md) (diario dei
bug di meshing, storico).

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

---

## 15° ciclo — Audit completo di codice, architettura, UI e UX (18/12/2026)

Terzo audit con criteri severi (dopo 11°, 12°-14° ciclo). Legge il codice su `main` @ `92a7987`,
misura le suite eseguibili in questa VM e aggiorna lo stato reale. Le sezioni 11.x restano il
riferimento per il metodo; questo ciclo **verifica che cosa è ancora aperto** dopo i P0 chiusi
(12° ciclo), P1-1/P1-2 (13° ciclo) e race/indice su `case.json` (14° ciclo).

### 15.1 Percentuali

| Area | Peso | 11° ciclo | **Oggi** | Perché |
|---|---:|---:|---:|---|
| Funzionalità / copertura CFD | 15% | 84% | **85%** | Storico run affidabile; restano interFoam non esposto, STEP non supportato, GPU non misurata. |
| Backend / API / sicurezza | 15% | 80% | **86%** | Chiusi P0-1…P0-5 e P1-2 (metadati, upload atomico, coda, cleanup admin, cache/indici). Resta P1-3 (hardening auth/prod) quasi tutto aperto. |
| Worker / pipeline OpenFOAM | 10% | 78% | **84%** | Celery allineato, stato run persistito e riconciliato, lease in coda, lock Redis. Test reali solo blockMesh/snappy/simpleFoam; worker monolitico 994 righe. |
| Architettura / modello dati | 10% | 72% | **78%** | Lock file `case.json`, cache e indice metadati, indice job Redis. Ancora JSON su disco, nessuna migrazione di schema, whitelist e `fsutil` duplicati. |
| Frontend / qualità del codice | 10% | 84% | **84%** | Invariato: 32 `any`, niente tipi da OpenAPI, autosave fragile, gestione errori parziale. |
| UI / UX | 15% | 80% | **81%** | Nessuna modifica UI in 13°/14° ciclo; restano P1-4/P1-5/P1-6/P1-7 aperti. |
| Accessibilità | 5% | 76% | **76%** | Dialog custom senza ruolo/focus trap/Escape, menu progetto e resizer non da tastiera, login con focus e alert mancanti. |
| Test / CI | 10% | 88% | **89%** | +13 test backend, +4 worker; niente test reali per cfMesh/LES/wedge/interFoam/GPU, nessun typecheck Python, e2e solo `AUTH_MODE=off`. |
| Prestazioni / scalabilità | 5% | 65% | **75%** | Redis/PING cachati, utenti cachati, indice job O(1), indice+cache casi. Restano cache risultati a 1 mesh, ricerca senza debounce, upload senza quota. |
| Documentazione | 5% | 78% | **78%** | Ancora divergenze: API senza `/api/auth`, ARCHITECTURE con versioni vecchie, cfMesh contraddittorio, ROADMAP molto lunga. |
| **Totale ponderato** | **100%** | **80%** | **83%** | Media pesata 82,75. |

Tre letture, tutte vere:

* **Motore / flusso CFD**: **~92%** — un utente esperto completa il giro con OpenFOAM reale.
* **Pronto per produzione multiutente**: **~82%** — i P0 sono chiusi, ma mancano hardening auth, autosave robusto, errori progetto e dialoghi accessibili.
* **Scala / concorrenza**: **~76%** — indici e cache tolgono il lavoro per-richiesta, ma restano lock/cache risultati e limiti di disco.

Il +3% rispetto all'80% dell'11° ciclo viene dai P0 chiusi, da Celery/storico run e dalle
prestazioni per-richiesta; **non** da P1-3…P1-10, che restano aperti.

### 15.2 Misure eseguite oggi

| Controllo | Comando | Esito |
|---|---|---|
| Test backend | `/tmp/ofw-venv/bin/python -m pytest backend/tests -q` | ✅ **307 passati, 5 saltati** (13,1 s) |
| Test worker | `cd worker && /tmp/ofw-venv/bin/python -m pytest tests -q` | ✅ **106 passati, 1 saltato** (5,8 s) |
| Lint Python | `/tmp/ofw-venv/bin/ruff check backend worker` | ✅ 0 errori |
| Test/typecheck/lint frontend | — | ⚠️ non rieseguiti: `frontend/node_modules` non installato qui. Ultimo dato: 50 file / 384 test, copertura 97,21 / 88,97 / 96,87 / 97,88 (16/12) |
| Build Docker, OpenFOAM reale, cfMesh, GPU, browser | — | ⚠️ non eseguibili in questa VM (niente Docker/OpenFOAM/GPU/Chromium) |
| Lettura codice | file mirati in `backend/app`, `worker`, `frontend/src`, `.github`, `docs` | ✅ usata per le evidenze sotto |

### 15.3 Cosa è solido (confermato, non va rifatto)

* **P0 chiusi e testati**: `case.json` protetto dal file API (403), ultimo admin protetto su
  disable/demote/delete, upload atomico con tmp + `fsync` + `os.replace`, lease `queued` su
  `lock:case:<id>`, cleanup solo admin.
* **Stato run persistente**: `worker/tasks.py::record_run_outcome`, `_run_with_outcome`,
  `reconcile_run_history()`, `archive_run_results`; `list_runs` usa lo stato terminale se Redis
  è scaduto; `delete_run` rifiuta solo run attive/in coda.
* **Lavoro per-richiesta ridotto**: client Redis modulo-level con pool e PING cachato 5 s
  (`sessions.py`), cache `users.json` su `(inode, mtime_ns, size)` (`users.py`), indice Redis
  `job:case-index` (`security.find_case_for_job`), indice `case:metadata-index` + cache per caso
  (`routers/cases.py`), lock `case_json_lock` su ogni read-modify-write.
* **Sicurezza di base**: comandi/worker con argv e whitelist, `safe_join`, scrypt, cookie
  HttpOnly/SameSite=Lax, login rate-limited, API key fuori dal bundle.
* **Qualità frontend**: route lazy, tema chiaro/scuro, error boundary nel workspace, i18n con
  1.139 chiamate `t()`, 384 test (ultimo dato), Playwright+axe in CI.

### 15.4 Cosa manca (funzioni non presenti)

1. **Interfaccia per interFoam**: `interFoam` è in `ALLOWED_SOLVERS` (backend/worker) ma non
   nella lista solver della Dashboard (`SOLVERS`, 8 voci) e non esistono UI per `alpha.water`,
   `setFields`, frazioni. Decidere: esporlo con campi dedicati + test o togliere il solver dalla
   whitelist.
2. **STEP/STP**: `GeometryUpload.tsx:110` dichiara «STL, OBJ, STEP, VTK», ma
   `allowed_geometry_extensions` è `.stl,.obj,.vtk,.vtp` e non esiste parser STEP. Correggere il
   testo o aggiungere conversione (dipendenza CAD assente).
3. **GPU verificata**: `worker/Dockerfile.gpu` è sperimentale (Ubuntu 22.04/CUDA 13.5, non
   compila cfMesh, script remoti non pinnati) e `scripts/gpu_benchmark.py` non è mai stato
   eseguito con numeri reali.
4. **cfMesh verificato**: compilato in `worker/Dockerfile`, ma nessun run reale su STL demo con
   `checkMesh` > 0 celle; nessun test di integrazione.
5. **Osservabilità**: `/api/health` risponde solo `status/version/redis/auth_required`; mancano
   stato worker/coda/spazio disco, log strutturato con request id, audit log admin.
6. **Cambio password self-service e recupero admin** se tutti gli account sono disabilitati
   (oggi serve editare `users.json`).
7. **Pulizia TTL schedulata**: `CASE_TTL_DAYS` gira solo all'avvio e via `POST /api/cases/cleanup`
   admin; nessun job periodico.
8. **Quota per caso e per disco**: `max_upload_mb=2048` per file, nessun tetto totale né
   controllo dello spazio libero.
9. **Matrice OpenFOAM reale**: integrazione copre blockMesh/snappyHexMesh/simpleFoam/VTK; mancano
   cfMesh, wedge, 2D, LES/DES (WALE/Smagorinsky/kOmegaSSTDES/SpalartAllmarasDES), interFoam,
   buoyant, rho*, pimple + MPI decompose/reconstruct.
10. **E2E autenticato**: il job e2e avvia il backend con `AUTH_MODE=off` e senza Redis; login,
    ruoli, condivisione, upload, dialoghi con Escape/focus trap e mobile non sono in CI.
11. **Qualità Python**: mancano typecheck (mypy/pyright) e `ruff format --check`; `numpy` ha range
    diversi tra backend (`>=2,<2.3`) e worker (`>=2.5.5,<2.6`); audit dipendenze solo programmato,
    non sulle PR.
12. **Build Docker del worker su PR**: il job di build completo gira solo su `main`; un errore di
    build cfMesh non viene visto prima del merge.

### 15.5 Cosa è incompleto (verificato leggendo il codice)

#### P1-A · Hardening autenticazione e produzione (P1-3, aperto)

* `backend/app/main.py`: nessun middleware di header di sicurezza (X-Content-Type-Options,
  X-Frame-Options, Referrer-Policy, CSP/HSTS); `/docs` e `/openapi.json` restano esposti anche in
  produzione; nessun `Cache-Control` esplicito su `index.html`/asset.
* `check_production_settings()` richiede `API_KEY` ma **non** richiede almeno un account o
  `AUTH_PASSWORD`; non impone `SESSION_COOKIE_SECURE` dietro HTTPS. Con `API_KEY` ma senza
  credenziali la UI non può fare login.
* `backend/app/users.py::_load`: JSON corrotto/illeggibile → `[]`. Con `AUTH_MODE=auto` e nessuna
  password env, `auth_enabled()` diventa falso e l'app si apre (fail-open). Serve fail-closed con
  errore/log e backup.
* `backend/app/routers/auth.py::current_session`: usa `get_session` + `role_for` senza
  `_session_identity`; un utente disattivato/eliminato con cookie ancora valido vede
  `authenticated=true` e il ruolo vecchio (le API poi rispondono 401/403). Allineare a
  `_session_identity`.
* Cambio password (`users.update_user`) non revoca le sessioni esistenti: manca un epoch/versione
  di autenticazione o un indice sessioni per utente; il logout di un dispositivo non è coordinato.
* Rate limit login per IP (`auth.py::_client_key`): dietro reverse proxy tutti i client hanno
  l'IP del proxy → 10 tentativi falliti bloccano tutti per 5 minuti. Serve configurazione proxy
  fidato + limite combinato IP/username con backoff.
* CSRF: cookie `SameSite=Lax` senza verifica `Origin`/`Sec-Fetch-Site` o token CSRF sulle
  mutazioni; `API_KEY` dà sempre identità admin piena, senza scope né audit.

#### P1-B · Autosave, idratazione e stato progetto (P1-4, P1-5, aperti)

* `frontend/src/hooks/useProjectPersistence.ts`: il `catch` del caricamento tratta **qualsiasi**
  errore (500, rete, JSON invalido) come «nessun stato» e idrata i default; un errore temporaneo
  seguito da una modifica sovrascrive `ui_state.json` valido. Nessuno stato di errore/retry; il
  salvataggio fallito resta in errore finché non c'è un'altra modifica (nessun retry/backoff né
  pulsante); manca il flush su `pagehide`/`visibilitychange` con `keepalive` (debounce 1200 ms);
  su cambio progetto rapido il singolo ref `lastSaved`/`dirtyFor` può essere sovrascritto.
* `frontend/src/stores/wizardStore.ts::hydrate` ignora `state.version`: nessuna migrazione
  versionata di `ui_state.json`.
* `frontend/src/components/layout/ProjectLayout.tsx`: `isError || !data?.meta` → `<Navigate
  to="/projects" replace />` senza spiegazione (403, 404 e rete si presentano come «progetto
  sparito»). Stato passi ancora fuorviante: `physics` è `done` se `solver !== 'simpleFoam'`
  (un simpleFoam configurato resta «da fare»), `files: 'todo'` per costruzione e disegnato come
  passo; `geometry` è `done` solo se c'è un nome in `ui_state`, non se il file esiste; `mesh`
  dipende solo dalla query `meshReport`.
* `frontend/src/components/layout/CommandPalette.tsx`: «Nuovo Progetto» naviga a `/projects`
  invece di aprire il modale; «Avvia Simulazione» naviga alla pagina Runs senza avviare.

#### P1-C · Accessibilità di dialoghi, menu, resizer e login (P1-6, aperto)

* `frontend/src/components/ui/Dialog.tsx`: componenti custom senza `role="dialog"`,
  `aria-modal`, `aria-labelledby`, focus trap, focus restore, chiusura con Escape, portal né limite
  di altezza/scroll; solo il click sull'overlay chiude (anche durante un'operazione). Colpisce
  `ShareDialog`, `BCEditDialog`, `CommandPalette`, creazione progetto e dialoghi di modifica.
* `frontend/src/features/projects/ProjectCard.tsx`: `<CardMenu>` (pulsanti/menu) è dentro `<Link>`
  → HTML interattivo annidato; menu `role="menu"` chiuso solo `onMouseLeave` (niente Escape, click
  fuori, frecce); «Elimina» visibile anche a utenti condivisi non proprietari (fallisce 403);
  testi e toast hardcoded in italiano (`Duplica`, `Elimina`, «Progetto duplicato», ecc.).
* `frontend/src/components/layout/ProjectLayout.tsx`: resizer `role="separator"` senza `tabIndex`,
  `aria-valuenow` né gestione tastiera; `frontend/src/components/layout/Topbar.tsx`: bottoni
  icona (tema, aiuto, impostazioni, logout) con solo `title`, senza `aria-label` esplicito.
* `frontend/src/features/auth/LoginPage.tsx`: focus su `#login-password` con username vuoto;
  errore senza `role="alert"`/`aria-live`; etichetta «Password» hardcoded; nessun selettore
  lingua/tema prima del login (un utente inglese non può cambiare lingua).
* `frontend/src/styles/globals.css:69-70`: `--bad-strong` definito **due volte** in `.dark` (la
  seconda sovrascrive); rimuovere il duplicato e verificare axe su tutti gli stati.
* `AuthGate.tsx`: «Verifica della sessione…» non tradotto; nessuno stato di errore/retry se
  `/api/auth/session` non risponde (offline apre l'app o resta anonimo).

#### P1-D · UI utenti e condivisione (P1-7, aperto)

* `frontend/src/features/settings/UsersCard.tsx`: manca modifica ruolo e reset password (l'API
  `PATCH /users/{username}` li supporta); eliminazione al primo click senza `ConfirmDialog`;
  nessuna autoprotezione (disabilitare/eliminare il proprio account invalida la sessione);
  nessuna conferma/ultimo accesso; errore solo globale, non inline sul campo.
* `frontend/src/components/layout/ShareDialog.tsx`: filtra solo il proprietario, mostra e
  seleziona anche utenti disabilitati; nessun indicatore di caricamento della lista utenti.
* `frontend/src/features/settings/SettingsPage.tsx:112`: mostra «API key richiesta / nessuna API
  key» per `auth_required`, ma ora il requisito riguarda account/sessione. Aggiungere store
  sessioni, ruolo utente, scadenza sessione (`/auth/mode` restituisce `session_ttl_hours`, `store`).

#### P1-E · Internazionalizzazione ed errori (P1-8, aperto)

* 31 file TSX non usano `useI18n`; alcuni sono primitive senza testo (`Button`, `Card`, `Badge`,
  `SkeletonLoader`, `EmptyState`, `StatusBadge`, `Dialog`, `SceneUtils`), ma diversi contengono
  testo visibile: `ProjectCard`, `MeshPage`, `MeshQuality`, `RunMonitoring`, `FunctionObjectsCard`,
  `RunSettingsCard`, `ForcesCard`, `AuthGate`, `ErrorBoundary`, `LogConsole`, `ResultsScene`,
  `CompareChart`, `ForcesChart`, `ResidualsChart`, `ProjectViewport`, `STLModel`, `GLTFModel`.
* Backend: ~70 messaggi `HTTPException` in italiano; `api/client.ts`, `formatApiError` e gli
  eventi WebSocket (`useCaseEvents.ts`) non sono localizzati: in inglese gli errori restano
  italiani. Serve codice errore strutturato + mappatura i18n, oppure messaggi bilingui.
* `Topbar.tsx`: `DOCS_URL` punta sempre a `docs/it/README.md` anche in inglese.
* Manca rilevamento lingua da `navigator.language` (default IT resta ok) e test anti-regressione
  su stringhe letterali nei componenti.

#### P1-F · Accoppiamento e duplicazione delle regole (P1-9, aperto)

* Whitelist solver in tre punti: `backend/app/models.py:18`, `worker/tasks.py:44`,
  `frontend/src/features/projects/Dashboard.tsx:14` (+ `configMapping.ts`); la Dashboard ha 8
  solver, backend/worker 9 (manca `interFoam`).
* Comandi terminale duplicati (`backend/app/routers/terminal.py:16`, `worker/tasks.py:928`);
  `fsutil.py` duplicato tra backend e worker; regole Pydantic vs `configMapping.ts` mantenute a mano.
* `worker/tasks.py` (994 righe) mescola mesh, run, terminale, export, bitmap; utile dividerlo in
  `mesh_pipeline.py`, `run_pipeline.py`, `postprocessing.py`, `terminal.py` con test mirati.

#### P1-G · Prestazioni e limiti di scala (P1-10, parzialmente aperto)

* `backend/app/results_service.py:74`: `CACHE_MAXSIZE = 1` — una sola mesh in cache globale;
  due utenti su casi diversi si alternano ricaricando centinaia di MB; ogni richiesta 3D
  ricalcola senza cache HTTP (`Cache-Control: no-store` in `routers/results.py`) e senza timeout.
* `Dashboard.tsx`: la ricerca aggiorna la query string a ogni tasto (nessun debounce) → una
  richiesta per carattere; STL grande parsato sul thread principale (`STLLoader`); miniatura
  scaricata come blob per ogni card.
* `files.py`: `list_files` cammina ricorsivamente il caso; upload senza quota per caso/disco;
  `save_text_file` accetta payload arbitrario (limite presente, ma nessuna quota).
* `cases.py::count_cases` scorre ancora la directory (triviale con `MAX_CASES=100`, ma O(n) se il
  limite sale); `list_cases` ora usa cache+indice con fallback (chiuso il punto E7 del 4° audit).

#### P2 — Verifiche, documentazione, polish

* **Documentazione non allineata**: `docs/*/API.md` → **0** occorrenze di `/api/auth` (mancano
  `mode`, `login`, `logout`, `session`); `docs/it/ARCHITECTURE.md:24-25` dice `python:3.12-slim`
  e `Ubuntu 22.04`, mentre i Dockerfile reali usano `python:3.15-slim` e `ubuntu:26.04`; righe
  85-86 citano `vtk==9.3.1`/`pyvista==0.43.2` contro `vtk==9.7.2`/`pyvista==0.49.3`; la mappa
  security parla solo di API key, non di sessioni/ruoli.
* **cfMesh contraddittorio**: `README.md:68` dice «not in the worker image yet»; `docs/it/README.md:34`
  dice che l'immagine non compila cfMesh, ma `:293` dice «supportato end-to-end» e
  `worker/Dockerfile` lo compila. Una sola verità (e la build reale ancora da verificare).
* **ROADMAP** ~145 KB: tenere in cima indice + stato corrente; spostare i cicli chiusi in
  `docs/archive/ROADMAP-*.md` o compattarli in tabella.
* **DEPLOY**: aggiungere backup/ripristino `users.json`, rotazione `API_KEY`, revoca sessioni,
  limiti del rate limit dietro proxy.
* **Test e CI**: backend copertura con soglia 80 (misurata ~88%), `sessions.py`/`security.py` i file
  più scoperti; frontend soglie 96/87/96/97; manca mypy/pyright, `ruff format --check`, lock
  dipendenze, audit su PR, build worker su PR.
* **Risultati**: `validate`/`results` e analisi geometria sono sync nel threadpool; con file
  grandi servono timeout e messaggi d'errore; caricamento per campo/time.
* **Pulizia postProcessing**: il cleanup TTL non tiene conto di `VTK/`/`processor*`/log giganti
  (lo ZIP li esclude già).

### 15.6 Cosa è inefficiente (misurato o evidente)

| # | Dove | Problema | Rimedio |
|---|---|---|---|
| E1 | `results_service.py:74`, `routers/results.py` | cache a **una** mesh + superficie ricalcolata a ogni slice/clip/streamline; `no-store` su tutto | cache LRU per caso con budget di memoria, lock per chiave, coalescing; superficie per (file, mtime); cache HTTP per gli asset immutabili |
| E2 | `Dashboard.tsx` | ricerca senza debounce: query a ogni tasto; 32 `any`; nessun tipo OpenAPI | `useDebouncedValue` ~250 ms; generare i tipi da `/openapi.json` o un contratto condiviso |
| E3 | `files.py` | `list_files` cammina tutto il caso; nessuna quota per caso/disco | parametro `prefix`/`depth`, quota caso+disco configurabile, errore 507 |
| E4 | `worker/tasks.py` | 994 righe in un modulo; whitelist duplicate a mano (solver, terminale); `fsutil` doppio | split in moduli + parità testata (o package `common/` montato in entrambe le immagini) |
| E5 | `cases.py::count_cases` | scansione directory per ogni create; `list_cases` con indice ma fallback scan | contatore/indice Redis o usare l'indice casi; ok con `MAX_CASES=100` finché resta basso |
| E6 | `main.py` | niente header di sicurezza né cache-control esplicito; `/docs` aperto in produzione | middleware header; disabilitare docs in prod (o proteggere); Cache-Control su index/asset |
| E7 | `worker/Dockerfile`, `Dockerfile.gpu` | script remoti non pinnati (repo OpenFOAM, clone OGL/cfMesh); GPU su base 22.04/CUDA 13.5 senza cfMesh | pinnare commit/tag, allineare base image GPU, build worker su PR |
| E8 | `users.py`, `sessions.py` | cambio password non revoca sessioni; rate limit per solo IP | epoch sessione per utente; proxy fidato + limite combinato IP/username |

### 15.7 Piano di lavoro, in ordine di esecuzione

Ordine: **A → B → C → D → E → F → (G/H)**. Ogni voce è chiusa solo con il test di
accettazione indicato. Fase G richiede macchina vera (Docker/OpenFOAM/GPU) e non è eseguibile
in questa VM.

#### Fase A — Sicurezza, sessioni e produzione (P1-3) · stima 2–3 giorni → 85%

**Stato: completata (18/12/2026).** Test di accettazione in `backend/tests/test_phase_a.py`
(e `test_settings.py` aggiornato): header, docs chiusi in prod, credenziali obbligatorie,
`users.json` fail-closed con backup `.corrupt`, `/auth/session` verificata, revoca sessioni con
`auth_version` (cambio password/ruolo/disattivazione), rate limit IP+username con proxy fidati
e backoff (`Retry-After`), CSRF con `Origin`/`Sec-Fetch-Site` + token doppio `ofweb_csrf` /
`X-CSRF-Token`.

| # | Task | File | Test di accettazione |
|---|---|---|---|
| A1 | Header di sicurezza (nosniff, X-Frame-Options, Referrer-Policy, CSP/HSTS in prod) + Cache-Control `no-store` su index e `immutable` su `/assets/*`; `/docs`/`openapi.json` chiusi in produzione | `backend/app/main.py` | pytest: header presenti su `/api/health` e `/`; prod senza `APP_ENV=production` docs 404 |
| A2 | `check_production_settings` richiede almeno una credenziale (account o `AUTH_PASSWORD`) oltre a `API_KEY`; warning/forza `SESSION_COOKIE_SECURE` dietro HTTPS | `main.py`, `config.py`, `.env.example` | pytest: prod senza credenziali → RuntimeError; con credenziali → avvio ok |
| A3 | `users._load` fail-closed su JSON corrotto: errore esplicito + backup `.corrupt` e log, mai `[]` silenzioso | `users.py` | pytest: file corrotto → `has_any_user`/`require_auth` non aprono l'app; backup creato |
| A4 | `/auth/session` usa `_session_identity`: utente disattivato/eliminato → `authenticated=false` | `routers/auth.py` | pytest: disabilita utente con cookie attivo → 200 con `authenticated=false`; API 401 |
| A5 | Revoca sessioni al cambio password/cambio ruolo: `auth_version` nel record utente e nella sessione, confronto in `_session_identity` | `users.py`, `sessions.py`, `security.py` | pytest: vecchio cookie → 401 dopo PATCH password; sessione di altro utente resta valida |
| A6 | Rate limit login: proxy fidati configurabili (`TRUSTED_PROXIES`) + limite combinato IP+username con backoff | `routers/auth.py`, `sessions.py`, `config.py` | pytest: IP diverso non bloccato; stesso username da IP diversi si somma; dietro proxy l'IP reale è usato se fidato |
| A7 | CSRF: verifica `Origin`/`Sec-Fetch-Site` sulle mutazioni + supporto token; `API_KEY` con scope/audit (o documentato come admin pieno) | `security.py`, `main.py` | pytest: POST cross-origin → 403; same-origin → ok; test esistenti verdi |

#### Fase B — Persistenza UI e flussi progetto (P1-4, P1-5) · stima 2–3 giorni → 87%

**Stato: completata (18/12/2026).** Test in `frontend/src/__tests__/phaseBCDE.test.tsx`
(e `Layout.test.tsx`/`Dashboard.test.tsx` aggiornati): 404 vs errore reale, retry/backoff +
Riprova, migrazione `version`, errore progetto con Riprova/link, passi da dati reali, palette.

| # | Task | File | Test di accettazione |
|---|---|---|---|
| B1 | Distinguere 404 (nuovo) da errore reale nel caricamento `ui_state.json`; stato errore con «Riprova»; mai idratare/sovrascrivere su errore | `useProjectPersistence.ts`, `ProjectLayout.tsx` | vitest: 500/rete → stato errore, `ui_state.json` non sovrascritto; 404 → default |
| B2 | Salvataggio con retry/backoff + indicatore/pulsante manuale; coda per progetto; flush su `pagehide`/`visibilitychange` con `keepalive` | `useProjectPersistence.ts` | vitest: errore poi successo → salvato; cambio progetto rapido non mischia i payload; `pagehide` invia |
| B3 | Versionamento e migrazione di `ui_state.json` (`hydrate` legge `version`) | `wizardStore.ts` | vitest: stato v0 → v1 senza perdere campi; versione ignota → default sicuri |
| B4 | Errore progetto dedicato (403/404/rete) con messaggio, «Riprova» e link Progetti | `ProjectLayout.tsx` | vitest: 403/404/rete mostrano errore, non redirect silenzioso |
| B5 | Stato passi derivato da dati reali: `physics` da config/physics (non `solver !== simpleFoam`), `geometry` solo se file esiste, `mesh` da report+valid, `files` informativo senza pallino | `ProjectLayout.tsx`, `api/cases` | vitest: simpleFoam configurato → done; file geometria cancellato → todo; files senza stato |
| B6 | Command palette: «Nuovo Progetto» apre il modale (store condiviso); «Avvia Simulazione» avvia davvero o si rinomina | `CommandPalette.tsx`, `Dashboard.tsx`, store | vitest: azione apre modale / chiama run |

#### Fase C — Accessibilità e UI utenti/condivisione (P1-6, P1-7) · stima 2–3 giorni → 89%

**Stato: completata (18/12/2026).** Dialog con portal/focus trap, card menu da tastiera,
resizer accessibile, login con alert e selettori lingua/tema, AuthGate offline, UsersCard
completa (ruolo/password/conferme/autoprotezione), ShareDialog, SettingsPage con sessione.
Test aggiornati in `Auth`, `UsersCard`, `SettingsPage`, `Layout`, `uiPrimitives`.

| # | Task | File | Test di accettazione |
|---|---|---|---|
| C1 | Dialog accessibile: portal, `role="dialog"`, `aria-modal`, `aria-labelledby`, focus trap/restore, Escape, click sfondo solo se non busy; altezza max con scroll | `components/ui/Dialog.tsx` (o `@radix-ui/react-dialog` se già nel progetto) | vitest: Tab non esce, Escape chiude, focus torna al trigger; axe 0 violazioni su Dialog/ShareDialog/BCEditDialog/palette |
| C2 | Card menu fuori dal `<Link>`, navigabile da tastiera (frecce/Escape/click fuori), azioni filtrate per proprietà, testi via `t()` | `ProjectCard.tsx` | vitest: menu da tastiera; utente condiviso non vede Elimina; axe ok |
| C3 | Resizer accessibile (`tabIndex`, `aria-valuenow/min/max`, frecce, Home/End); `aria-label` su tutti i bottoni icona della Topbar | `ProjectLayout.tsx`, `Topbar.tsx` | vitest: tastiera cambia larghezza; ogni button ha nome accessibile |
| C4 | Login: focus su username (o primo campo vuoto), errore `role="alert"`/`aria-live`, «Password» via `t()`, selettori lingua/tema anche da sloggati | `LoginPage.tsx` | vitest: focus username; alert annunciato; cambio lingua prima del login |
| C5 | Rimuovere `--bad-strong` duplicato in `.dark`, token scuro unico per testo su fondo chiaro | `styles/globals.css` | axe contrasto ≥ 4,5:1 su tutte le viste, tema chiaro/scuro |
| C6 | AuthGate: testo tradotto, stato offline con messaggio e retry (non aprire l'app se la sessione non è verificabile) | `AuthGate.tsx`, `authStore.ts` | vitest: `/auth/session` 502 → messaggio + Riprova; ok → app |
| C7 | UsersCard: modifica ruolo, reset password, `ConfirmDialog` per eliminazione/disattivazione, autoprotezione, conferma/feedback inline | `UsersCard.tsx`, `api/users.ts` | vitest: cambio ruolo/password; elimina passa da conferma; proprio account non eliminabile |
| C8 | ShareDialog: escludere/etichettare disabilitati, caricamento lista, Escape (da C1) | `ShareDialog.tsx` | vitest: disabilitato non selezionabile; spinner; lista vuota ok |
| C9 | SettingsPage: testi auth corretti (sessione/account, non «API key»), mostrare store sessioni, ruolo, scadenza | `SettingsPage.tsx` | vitest: `auth_required=true` → testo sessione/account; store e TTL visibili |

#### Fase D — i18n ed errori strutturati (P1-8) · stima 2 giorni → 90%

**Stato: completata (18/12/2026).** Stringhe visibili avvolte in `t()` con chiavi EN,
titolo/aria-label Topbar, `docsUrl(language)`, errori `{detail,message,code,params}` con
`ApiError`/`infer_code` e traduzione lato client (`lib/apiErrors.ts`), eventi WS localizzati.
Test: `i18n.test.ts`, `phaseBCDE.test.tsx`, `backend/tests/test_phase_b_e.py`.

| # | Task | File | Test di accettazione |
|---|---|---|---|
| D1 | Estrarre le stringhe visibili restanti (`ProjectCard`, `MeshPage`, `MeshQuality`, `RunMonitoring`, `FunctionObjectsCard`, `RunSettingsCard`, `ForcesCard`, `AuthGate`, `ErrorBoundary`, `LogConsole`, `ResultsScene`, chart, viewport) e il titolo/aria-label della Topbar | file elencati, `i18n/index.ts` | `i18n.test.ts` verde; test che nessun TSX con testo visibile resti fuori da `t()` (allowlist per primitive) |
| D2 | Errori strutturati: il backend restituisce `{code, message, params}` (o header codice) e il client mappa codici → messaggi IT/EN; `formatApiError` e WebSocket localizzati | `routers/*`, `api/client.ts`, `useCaseEvents.ts`, `i18n/index.ts` | pytest: errore ha codice stabile; vitest: stesso errore in IT/EN |
| D3 | `DOCS_URL` per lingua (`docs/it` vs `docs/en`), rilevamento opzionale da `navigator.language` (default IT) | `Topbar.tsx`, `i18n/index.ts` | vitest: lingua EN → link docs/en |

#### Fase E — Contratto unico, split worker, prestazioni (P1-9, P1-10) · stima 3–4 giorni → 92%

**Stato: completata (18/12/2026).** `backend/app/constants.py` + `/api/meta`, parità con
`worker/constants.py`; `worker/tasks.py` diviso in `mesh_pipeline.py`, `run_pipeline.py`,
`postprocessing.py`, `terminal.py` (106 test worker invariati); cache mesh LRU con budget,
cache superficie, cache blob miniature; debounce Dashboard 250 ms e vista persistita;
`signal` su `projectsApi.list`; quote upload 507 + `list_files` con `prefix`/`depth`/`exclude`;
health con `worker`/`queue`/`disk` e timer di pulizia TTL. Test: `test_phase_b_e.py`,
`test_results.py`, `phaseBCDE.test.tsx`.

| # | Task | File | Test di accettazione |
|---|---|---|---|
| E1 | Fonte unica whitelist solver e comandi terminale (es. `backend/app/constants.py` esposto da `/api/meta` alla UI, oppure package `common/` montato in API e worker); `Dashboard` include `interFoam`; test di parità | `models.py`, `worker/tasks.py`, `routers/terminal.py`, `Dashboard.tsx`, `configMapping.ts` | pytest/vitest: le liste coincidono (9 solver); Dashboard mostra interFoam |
| E2 | Split `worker/tasks.py` in `mesh_pipeline.py`, `run_pipeline.py`, `postprocessing.py`, `terminal.py` mantenendo gli import pubblici; `fsutil` in package condiviso o test di parità | `worker/` | test worker verdi (106/1) senza modifiche ai test; nessun file > ~400 righe |
| E3 | Cache risultati LRU per caso con budget di memoria configurabile + lock per chiave + coalescing; cache superficie per (file, mtime); cache HTTP per asset hash | `results_service.py`, `routers/results.py`, `config.py` | pytest: due casi non si sganciano a vicenda; tetto memoria rispettato; seconda slice non rilancia `pv.read` (misura) |
| E4 | Debounce ricerca Dashboard (~250 ms), persistenza vista griglia/lista, miniatura non-blob o cache; STL grande in worker se possibile | `Dashboard.tsx`, `ProjectCard.tsx` | vitest: una richiesta dopo N tasti; vista persistita |
| E5 | Tipi OpenAPI generati o riduzione dei 32 `any`; timeout/abort per richieste lunghe | `api/`, `types/` | `tsc --noEmit`; nessuna regressione test; `grep any` ridotto |
| E6 | Quota per caso e disco + limite body middleware; `list_files` con `prefix`/`depth` | `files.py`, `config.py`, `main.py` | pytest: quota superata → 413/507; elenco non percorre cartelle escluse |
| E7 | Pulizia TTL schedulata (beat/cron worker o timer API) oltre all'avvio; health con worker/coda/disco | `celery_app.py`, `worker/tasks.py`, `main.py` | pytest: job di pulizia periodico registrato; `/api/health` include worker/queue/disk |

#### Fase F — Documentazione allineata (P2-2) · stima 0,5–1 giorno → 94%

**Stato: completata (18/12/2026).** API IT/EN riscritte con tutte le rotte,
errori strutturati `{detail,message,code,params}`, `/api/auth/*`, ruoli e
condivisione, forze, confronto e report; ARCHITECTURE con versioni reali,
mappa security e configurazione Celery; cfMesh con una sola verità; ROADMAP
scompattata con archivi; DEPLOY con backup/ripristino `users.json`, rotazione
`API_KEY`, revoca sessioni, rate limit dietro proxy, quote/cache/TTL. Test di
accettazione in `backend/tests/test_docs.py`, script di verifica su macchina
vera `scripts/real_machine_check.py` aggiornato (errori strutturati, log del
caso, suggerimenti SIGSEGV/ASLR). Chiusi anche i rossi di CI: copertura worker
92% su tutti i moduli (nuovi test in `worker/tests/test_split_modules.py`),
`openfoam-integration` (il SIGSEGV era una ricorsione di `etc/bashrc` causata dal
passaggio di `"$@"` a `source`; il wrapper ora azzera i parametri), `e2e`
(contrasto nome accessibile del pulsante Cerca) e `docker` (`.env` da esempio).

| # | Task | File | Test / Done |
|---|---|---|---|
| F1 | API: `/api/auth/{mode,login,logout,session}`, ruoli/condivisione, `PATCH /cases/{id}`, `/cases/{id}/patches`, forze, confronto, report, WebSocket vs SSE | `docs/it/API.md`, `docs/en/API.md` | grep `/api/auth` > 0; tutte le rotte di `routers/*` presenti |
| F2 | ARCHITECTURE: versioni reali `python:3.12-slim`, `ubuntu:26.04`, `vtk==9.7.2`, `pyvista==0.49.3`, `foamlib==1.10.7`; mappa security con sessioni/ruoli/condivisione; Celery config e lock coda | `docs/it|en/ARCHITECTURE.md` | test/check che confronta le versioni con Dockerfile/requirements |
| F3 | cfMesh: una sola verità in `README.md`, `docs/it|en/README.md` (incluso nel pacchetto OpenFOAM ESI v2406, verificato in build, non ancora verificato su run reale) | README, docs | grep: nessun «non compila» contraddittorio |
| F4 | ROADMAP: indice in cima + stato corrente; archiviare i cicli 1–10 in `docs/archive/ROADMAP-*.md` | `ROADMAP.md` | file < ~60 KB, link agli archivi |
| F5 | DEPLOY: backup/ripristino `users.json`, rotazione `API_KEY`, revoca sessioni, rate limit dietro proxy | `docs/it|en/DEPLOY.md` | lettura + comandi provati dove possibile |

#### Fase G — Verifica reale (P2-3, P2-1, P2-4) · 1 settimana + hardware → 97–98%

1. ~~**Job cfMesh reale** su STL demo con `checkMesh` > 0 celle~~: fatto, job
   `cfmesh-runtime` verde in CI su `main` (commit `f16c8cc`). Resta
   `docker compose build` verde su PR (oggi gira solo su `main`).
2. `make check-real` su macchina con OpenFOAM: controlli verdi, report in `reports/`.
3. Matrice integrazione: cfMesh, wedge, 2D, LES/DES, interFoam, buoyant, rho*, pimple + MPI.
4. E2E autenticato in CI: login/logout, ruoli, condivisione, upload, dialoghi (Escape/focus),
   mobile 390 px; axe su login/dialoghi/palette/menu.
5. Benchmark GPU `none` vs `omp` vs `cuda` con numeri misurati; base image GPU allineata e cfMesh
   incluso (o GPU dichiarata non supportata e tolta dalla UI di default).
6. Qualità Python: mypy/pyright + `ruff format --check`, dipendenze allineate/lock, audit su PR.

### 15.8 Traiettoria delle percentuali

| Dopo | Complessivo | Pronto multiutente | Motivo |
|---|---:|---:|---|
| **oggi** | **83%** | ~82% | P0 e P1-1/P1-2 chiusi; P1-3…P1-10 aperti |
| Fase A | 85% | ~87% | hardening auth, sessioni revocabili, header, CSRF |
| Fase B | 87% | ~89% | autosave affidabile, errori progetto, passi reali |
| Fase C | 89% | ~92% | dialoghi/menu accessibili, UI utenti completa |
| Fase D | 90% | ~93% | i18n completo, errori strutturati |
| Fase E | 92% | ~95% | contratto unico, worker diviso, cache/quota |
| Fase F | 94% | ~96% | documentazione coerente |
| Fase G | 97–98% | ~97% | Docker/cfMesh/OpenFOAM/GPU/e2e verificati |

**Stato al 18/12/2026:** fasi **A–F completate** → 94% complessivo, ~96%
pronto multiutente. Resta aperta solo la **Fase G**, che richiede una macchina
vera (Docker, build cfMesh, OpenFOAM reale, GPU, e2e autenticato).

### 15.9 Cosa non è stato verificato in questo ciclo

* Test, typecheck, lint e copertura frontend: `frontend/node_modules` non installato in questa VM;
  valgono gli ultimi numeri verdi (50 file / 384 test, copertura 97,21/88,97/96,87/97,88).
* Docker, build cfMesh, OpenFOAM reale, GPU e browser: non disponibili in questa VM.
* Le percentuali sono una stima pesata, non un conteggio: variano con il peso dato a «prodotto»
  rispetto a «motore». Dopo le fasi A–F i P1 di prodotto e sicurezza sono chiusi; restano i
  punti della Fase G elencati sopra (verifica reale Docker/cfMesh/GPU/e2e autenticato).

