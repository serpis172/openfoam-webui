# ROADMAP — archivio dei cicli 11–14

> Estratto storico di `ROADMAP.md` (audit 11°, chiusura dei P0, P1-1/P1-2, race `case.json` e indice metadati).
> I percorsi citati sono relativi alla radice del repository. Il documento corrente e' [`ROADMAP.md`](../../ROADMAP.md).

---

## 11° ciclo — Audit completo di codice, architettura, UI e UX (16/12/2026)

> Le percentuali dei cicli precedenti (9° ciclo: 94%) misuravano soprattutto la copertura
> funzionale. Questo audit usa criteri più severi: sicurezza, robustezza, UX, accessibilità,
> manutenibilità, prestazioni e verificabilità. **Il valore corrente è 80% complessivo.**

### 11.1 Sintesi e percentuali

**Verdetto breve:** il flusso CFD principale è completo e ben protetto (validazione Pydantic
+ foamlib, lock Redis, annullamento cooperativo, WebSocket, risultati server-side, test
numerosi). I problemi che impediscono di considerarlo pronto per produzione multiutente sono
concentrati in **tre bug critici** (bypass dei permessi via `case.json` dal file API, blocco
dell'ultimo amministratore, upload non atomico), nella **configurazione Celery divisa tra API
e worker**, in **inefficienze per-richiesta** (Redis e `users.json` riletti a ogni chiamata),
in **problemi di accessibilità dei dialoghi/menu** e in **alcune incoerenze tra UI, backend e
documentazione**.

| Area | Peso | % attuale | Cosa manca per arrivare al 90%+ |
|---|---:|---:|---|
| Funzionalità / copertura CFD | 15% | 84% | flusso principale maturo; interFoam non esposto dalla UI, STEP pubblicizzato ma non supportato, GPU sperimentale non verificata |
| Backend / API / sicurezza | 15% | 80% | protezione `case.json`, ultimo admin, upload atomico, lock su coda, header di sicurezza, hardening auth |
| Worker / pipeline OpenFOAM | 10% | 78% | configurazione Celery unica, stato run persistente dopo la scadenza dei result, test reali su più solver/mesher |
| Architettura / modello dati | 10% | 72% | duplicazione solver/comandi/fsutil tra API, worker e UI; persistenza JSON su filesystem; nessuna indicizzazione; nessuna migrazione di schema |
| Frontend / qualità del codice | 10% | 84% | 32 `any`, niente tipi generati dall'OpenAPI, gestione errori di salvataggio/caricamento da irrobustire |
| UI / UX | 15% | 80% | login focus/language, conferme e gestione utenti incomplete, errori progetto silenziosi, autosave fragile, dialoghi/menu non accessibili da tastiera |
| Accessibilità | 5% | 76% | Dialog custom senza focus trap/Escape/ARIA, menu progetto e resizer non da tastiera, etichette icon-only, token `--bad-strong` duplicato |
| Test / CI | 10% | 88% | e2e solo in modalità aperta, nessun test reale per LES/DES/wedge/cfMesh/interFoam/GPU, manca typecheck Python, soglie da alzare |
| Prestazioni / scalabilità | 5% | 65% | Redis e `users.json` a ogni richiesta, scansione di tutti i casi, cache risultati a una sola mesh, ricerca Dashboard senza debounce |
| Documentazione | 5% | 78% | ARCHITECTURE e README non allineati a Dockerfile/requirements; contraddizioni su cfMesh; ROADMAP molto lunga e storica |
| **Totale ponderato** | **100%** | **80%** | (`~80%`; lettura demo: ~89%, robustezza produzione: ~74%, scala/concorrenza: ~66%) |

Verifiche eseguite in questo audit:
- backend: **282 passed, 5 skipped**, copertura **88%** (soglia CI 80%);
- worker: **102 passed, 1 skipped** (nessuna modifica al worker in questo ciclo);
- frontend: **50 file / 384 test**, copertura **97,21 / 88,97 / 96,87 / 97,88** (soglie 96/87/96/97);
- riproduzione manuale del bug «ultimo admin disattivato» (script con `TestClient`: PATCH 200,
  poi login 409 perché `has_credentials()` diventa falso);
- tentativo di apertura UI corrente con Chromium fallito nella VM (`libcups.so.2` assente):
  la UI è stata rivista da codice e screenshot esistenti, non da un nuovo giro visivo.

---

### 11.2 Cosa è solido (non va rifatto)

- **Generazione dizionari tipizzata e verificata**: whitelist in `backend/app/models.py`,
  rilettura con foamlib, nessun f-string libero nei campi (eccezione documentata per
  `blockMeshDict`/`snappyHexMeshDict`, verificata con `assert_parses`).
- **Isolamento comandi**: `worker/tasks.py` usa argv list e whitelist, `foam_command` esegue
  `exec` senza `shell=True`, `case_id` validato due volte, path confinati con `safe_join`.
- **Concorrenza base**: lock Redis per caso con token e Lua compare-and-delete, TTL rinnovato
  durante gli step, `case_write_lock` per le scritture API, `write_text_atomic` per i JSON di
  stato, `ui_state.json` escluso dal lock perché OpenFOAM non lo legge.
- **Osservabilità del run**: eventi Redis Pub/Sub, WebSocket con snapshot/backoff, fallback
  polling, residui iniziali, log tailer incrementale, annullamento cooperativo del process group.
- **Risultati**: formato binario OFB1 compatto, decimazione a 400k triangoli, cache con lock,
  nessun container viewer separato.
- **Sicurezza di base**: password scrypt, cookie HttpOnly/SameSite=Lax, sessione Redis con
  fallback in memoria, rate limit login, API key non più nel bundle, CORS senza `*` in produzione,
  controllo configurazione produzione all'avvio.
- **Qualità test**: copertura frontend alta, CI con lint/typecheck/test/coverage/e2e+axe,
  job OpenFOAM reale, build Docker API su PR, audit dipendenze schedulato, dipendenze Python
  quasi tutte pinnate.
- **UI**: layout a 3 pannelli, route lazy, temi chiaro/scuro, token contrastati, empty/error
  state in Dashboard, i18n con 1.139 chiamate `t()`, command palette, scorciatoie; base solida.

---

### 11.3 Problemi trovati, per gravità

#### P0 — Bloccanti (sicurezza, accesso, perdita dati)

**P0-1. Bypass del controllo accessi tramite il file API (`case.json`)**
- File: `backend/app/routers/files.py` — `save_text_file` (riga 219), `delete_file` (176),
  `upload_file` (96). Solo `ui_state.json` e `config.json` hanno un ramo speciale; `case.json`
  segue il ramo generico.
- Un utente standard con cui il caso è condiviso ha accesso in scrittura ai file del caso
  (`check_case_access` consente `shared_with` su tutte le operazioni non owner-only). Può
  fare `PUT /api/files/{id}/text/case.json` con `{"owner":"proprio_username"}` (o caricare
  `case.json` via upload) e diventare proprietario, ottenendo rinomina/eliminazione/condivisione;
  oppure cancellare `case.json` e rompere il caso. Con `upload` può anche scrivere un
  `config.json` non validato da Pydantic (il worker controlla solo solver/processors in parte).
- Fix: elenco centrale di file di metadati protetti (`case.json`, `config.json`, forse
  `postProcessing/report.json`/`residuals.json` solo se generati dal worker); vietare
  scrittura/upload/delete di `case.json` dal file API; per `config.json` ammettere solo il
  percorso validato o rifiutare upload; validare estensioni e contenuto; test dedicati con
  utente condiviso.
- Criterio di accettazione: shared user riceve 403/400 su PUT/DELETE/upload di `case.json`;
  `GET /cases/{id}` continua a funzionare; nessun test di regressione rotto.

**P0-2. Protezione dell'ultimo amministratore non funziona**
- File: `backend/app/users.py` — `update_user` (129–165), controllo alle righe 155–160.
- `target` viene modificato in memoria, ma `count_enabled_admins()` (85) rilegge il file dal
  disco **prima** di `_save(users)`: vede ancora il vecchio stato. Inoltre il controllo scatta
  solo se `disabled=True` e `count == 0`, non se l'ultimo admin viene declassato a `user`.
- Riproduzione verificata: unico admin locale `admin` (nessun `AUTH_PASSWORD` di bootstrap):
  `PATCH /api/users/admin {"disabled": true}` → **200**; `users.json` resta con un admin
  disattivato; al login successivo `has_credentials()` è falso → **409** «Autenticazione non
  configurata». Stesso problema declassando `admin` a `user`; il test esistente non lo copre
  perché usa l'admin bootstrap `root`.
- Fix: contare gli admin attivi sulla lista mutata (o dopo `_save` in transazione), bloccare
  sia `disabled=True` sia `role != admin` quando il conteggio scende a 0, considerare
  l'eventuale admin bootstrap `AUTH_USERNAME/AUTH_PASSWORD` come fallback; aggiungere test
  con e senza bootstrap e con due admin locali.
- Criterio: 422 sull'ultimo admin; 200 se esiste un altro admin attivo o il bootstrap;
  test `test_last_admin_disable_demote_delete` verdi.

**P0-3. Upload non atomico: un upload fallito distrugge il file esistente**
- File: `backend/app/routers/files.py:132`: `target.open("wb")` tronca subito il file di
  destinazione; in caso di `HTTPException` (413) o altro errore il blocco `except` esegue
  `target.unlink(missing_ok=True)` cancellando anche la versione precedente.
- Impatto: un upload interrotto di un STL/dizionario esistente causa perdita di dati; nessuna
  scrittura «tutto o niente».
- Fix: scrivere su file temporaneo nella stessa cartella (`.part`), `fsync`, `os.replace` solo
  a successo, unlink solo del temporaneo; limite di dimensione e quota; per `config.json`
  validare il JSON prima di sostituire.
- Criterio: test che simula 413/errore a metà upload e verifica che il file originale resti
  intatto e che non restino `.part`.

**P0-4. Finestra senza lock tra accodamento e inizio del job**
- File: `backend/app/routers/jobs.py:353–365` (`_dispatch`), `delete_case`/`cleanup_old_cases`
  in `cases.py:239–297`, lock acquisito solo dal worker in `worker/tasks.py` (`_run_locked`).
- `case_write_lock` viene rilasciato subito dopo `send_task` + `record_run`; il lock Redis del
  caso esiste solo quando il worker parte. Con worker occupato (`--concurrency=2`) o coda
  piena, un job in stato `queued` non blocca: si può accodare un secondo job (il secondo
  fallirà in avvio ma intanto è registrato), modificare config/upload, o cancellare il caso;
  `cleanup_old_cases` può rimuovere un caso con job ancora in coda perché `case_is_busy` vede
  il lock libero.
- Fix: prenotazione atomica alla dispatch (lock/lease con token del job, oppure campo
  `pending_job_id` + controllo in `ensure_case_free`, delete e cleanup), rilascio su cancel/
  errore di dispatch; introdurre `job_id` in `ensure_case_free` per non confondere job proprio.
- Criterio: test che accoda un job con worker fermo, tenta secondo run/delete/cleanup e
  ottiene 409; dopo l'avvio del worker il caso torna occupato fino a fine job.

**P0-5. `POST /api/cases/cleanup` accessibile a qualunque utente autenticato**
- File: `backend/app/routers/cases.py:284`. La rotta non ha `case_id` nel path, quindi la
  dipendenza `require_case_access` non fa nulla e `require_auth` accetta anche `role=user`.
  `cleanup_old_cases` itera **tutti** i casi in `settings.cases_root` senza filtro proprietario:
  un utente standard può far cancellare casi vecchi di altri utenti.
- Fix: richiedere `role == admin` (o `require_owner` per singolo caso) e restringere la pulizia
  ai casi posseduti se si vuole esporla anche agli utenti; test con utente standard → 403.

#### P1 — Alti (robustezza, sicurezza, UX, manutenzione)

**P1-1. Configurazione Celery divisa e storico run che scade in 24 h**
- `backend/app/celery_app.py` imposta `task_acks_late=True`, `task_time_limit` ecc., ma il
  worker usa un'app Celery separata: `worker/tasks.py:49` (`Celery("tasks", ...)` con soli
  broker/backend). Quindi nel worker non sono attive quelle impostazioni: ack anticipato,
  nessun time limit Celery, comportamento diverso dall'API.
- `result_expires` non è configurato (default 24 h). Lo storico in `case.json` conserva solo
  `job_id`; `jobs.py:397` interroga il result backend e, dopo la scadenza, `_task_state`
  ricade su `PENDING` → la UI mostra «queued» per run concluse ore prima. Peggio:
  `delete_run` (`jobs.py:461`) rifiuta con 409 le run in stato `PENDING`, quindi le voci
  scadute non si possono più eliminare.
- Fix: unificare la configurazione Celery (package condiviso o configurazione esplicita anche
  nel worker); persistire in `case.json`/archivio lo stato terminale, errore e `finished_at`
  quando il worker conclude; riconciliare all'avvio i job senza esito; rendere `delete_run`
  possibile per run non attive; test con meta Redis assente/scaduta.

**P1-2. Costo per-richiesta: Redis e `users.json` a ogni chiamata, scansioni O(n)**
- `backend/app/sessions.py:55` `_redis_or_none()` crea un nuovo client Redis ed esegue `PING`
  **a ogni** `get_session`/`create_session`/rate limit/`store_kind`. `require_auth` chiama
  `get_session`, poi `security._session_identity` chiama `users.get_user` → `_load()` legge e
  ri-analizza `users.json` dal disco a ogni richiesta autenticata.
- `backend/app/security.py:151` `find_case_for_job` scorre tutte le cartelle dei casi e
  ri-analizza ogni `case.json` per le rotte con `{job_id}` di un utente non admin.
- `list_cases`/`count_cases` scorrono tutte le cartelle e rileggono tutti i JSON a ogni
  richiesta; `max_cases=100` limita ma resta O(n) e senza indice.
- Fix: client Redis modulo-level con pool (chiamate `ping` solo all'avvio o con cache breve),
  cache utenti in memoria invalidata su scrittura/mtime, indice `job_id -> case_id` (hash
  Redis scritto in `record_run`), indice metadati (SQLite o manifest JSON rigenerabile) per
  elenco/filtri/paginazione; test di regressione su invalidazione utenti e job.
- Misura: aggiungere un micro-benchmark (es. 100 richieste autenticate) prima/dopo; non
  dichiarare speedup senza numero.

**P1-3. Hardening autenticazione e produzione**
- Nessun header di sicurezza HTTP/CSP/HSTS/X-Content-Type-Options/X-Frame-Options/Referrer-Policy
  (`backend/app/main.py` ha solo CORS). Aggiungere middleware; in produzione disabilitare o
  proteggere `/docs`/`/openapi.json`; cache-control esplicito su `index.html` (no-store) e
  asset hashati (immutable).
- `users._load` (`users.py:34`) restituisce `[]` su JSON corrotto/illeggibile: con
  `AUTH_MODE=auto` e nessuna password env, `auth_enabled()` diventa falso e `require_auth`
  tratta la richiesta come anonima admin (fail-open in sviluppo; in produzione con `API_KEY`
  il browser resta invece bloccato perché non ha credenziali → 409). Va gestito come errore
  esplicito (fail-closed con log/backup), non come «nessun utente».
- `/api/auth/session` (`routers/auth.py`) restituisce `authenticated=True` anche per un utente
  disabilitato/eliminato finché il cookie esiste; `role_for` può restituire un ruolo vecchio.
  Riusare `_session_identity` per allineare sessione e `require_auth`.
- Il cambio password (`PATCH /users/{username}`) non revoca le sessioni esistenti; disabilitare
  un utente invalida al primo uso ma le chiavi Redis restano fino a scadenza. Aggiungere
  `auth_version`/epoch per utente o indice sessioni per utente e revoca al cambio password.
- Rate limit login per `request.client.host`: dietro reverse proxy tutti i client hanno l'IP
  del proxy → 10 tentativi falliti bloccano **tutti** gli utenti per 5 minuti (DoS). Aggiungere
  configurazione proxy fidato (`TRUSTED_PROXIES`/`FORWARDED_ALLOW_IPS`) e rate limit combinato
  per-IP + per-username con backoff; documentare il limite.
- `check_production_settings` verifica solo `API_KEY` e CORS: in produzione con `API_KEY` ma
  senza account/`AUTH_PASSWORD`, la UI non può fare login (409). Richiedere almeno una
  credenziale, consigliare/forzare `SESSION_COOKIE_SECURE=true` dietro HTTPS e loggare un
  warning chiaro se manca.
- Cookie SameSite=Lax senza controllo Origin/CSRF esplicito sulle mutazioni: aggiungere
  verifica `Origin`/`Sec-Fetch-Site` o token CSRF per deploy su domini/sottodomini condivisi.
- `API_KEY` dà identità `admin` completa; per CI/script valutare chiavi con scope limitato e
  audit delle operazioni admin.

**P1-4. Autosave e idratazione progetto fragili**
- File: `frontend/src/hooks/useProjectPersistence.ts`. Il caricamento (`catch` riga 78)
  tratta **qualunque** errore (500, rete, JSON invalido) come «nessun stato» e idrata i
  default: un errore temporaneo seguito da una modifica sovrascrive `ui_state.json` valido.
  Non c'è stato di errore di caricamento né pulsante di retry; il salvataggio fallito (riga
  54) resta in errore finché non si fa un'altra modifica (nessun retry automatico/backoff).
- `mounted.current=false` + `void persist(...)` allo smontaggio non garantisce l'invio se la
  pagina si chiude: manca flush su `pagehide`/`visibilitychange` con `keepalive`; finestra di
  perdita di 1,2 s (debounce) e su cambio progetto il singolo ref `lastSaved` può essere
  sovrascritto da una PUT in volo del progetto precedente.
- `hydrate` ignora `state.version` (`wizardStore.ts`), quindi non c'è migrazione versionata.
- Fix: distinguere 404 (nuovo progetto) da errori reali; schermata di errore con retry;
  salvataggio con retry/backoff e pulsante manuale; flush su `pagehide` e al cambio progetto
  con coda per progetto; versionamento/migrazione di `ui_state.json`; test di errore/rete/
  cambio rapido progetto.

**P1-5. Errori progetto silenziosi e stato dei passi fuorviante**
- `frontend/src/components/layout/ProjectLayout.tsx:104`: qualsiasi `isError` o dato mancante
  fa `<Navigate to="/projects">` senza messaggio. Un 403 (accesso revocato/non condiviso),
  404 o rete assente riporta alla Dashboard senza spiegazione; l'utente non capisce perché il
  progetto è sparito.
- Stato passi (righe 106–115): `physics` è `done` solo se `solver !== 'simpleFoam'`, quindi un
  caso simpleFoam configurato resta «da fare»; `files` è sempre `todo`; `geometry` è `done` se
  c'è un nome in `ui_state`, anche se il file è stato cancellato. `mesh` dipende solo dalla
  query `meshReport`.
- Fix: schermata errore dedicata con codice (403/404/offline), pulsante Riprova e link
  Progetti; calcolare i passi da config/files/meshReport/run reali; test unitari.

**P1-6. Accessibilità di dialoghi, menu, resizer e login**
- `frontend/src/components/ui/Dialog.tsx`: overlay custom senza `role="dialog"`,
  `aria-modal`, `aria-labelledby`, focus trap, focus restore, chiusura con Escape (solo
  `ConfirmDialog` ha `onKeyDown` interno e `autoFocus` su Annulla), nessun portal e nessun
  limite di altezza/scroll. `ShareDialog`, `BCEditDialog`, `CommandPalette`, modale creazione
  progetto e dialoghi di modifica ne sono colpiti: Tab esce sul contenuto sottostante, Esc non
  chiude, il click sullo sfondo chiude anche durante un'operazione in corso.
- `ProjectCard.tsx`: `<Link>` contiene `<CardMenu>` con pulsanti/menu (righe 93/107): HTML
  interattivo annidato; menu con `role="menu"` senza navigazione frecce, niente Escape/click
  fuori (chiude solo `onMouseLeave`), e «Elimina» visibile anche a utenti condivisi non
  proprietari (fallisce con 403); testi hardcoded in italiano.
- Resizer `ProjectLayout.tsx:205`: `role="separator"` senza `tabIndex`, `aria-valuenow` e
  gestione tastiera; vari pulsanti icona in `Topbar.tsx` hanno solo `title` (tema, aiuto,
  impostazioni, logout) senza `aria-label`.
- Login: `LoginPage.tsx:21` mette il focus su `#login-password` mentre il campo username è
  vuoto (con multiutente si digita la password e si fallisce); nessun selettore lingua/tema
  nella schermata di login (l'utente inglese non può cambiare lingua prima di entrare); errore
  senza `role="alert"`/`aria-live`; etichetta «Password» hardcoded.
- CSS: `globals.css:69–70` definisce `--bad-strong` due volte in `.dark` (la seconda
  sovrascrive con il valore scuro 0 72% 38%): i testi che usano solo `text-bad-strong` senza
  variante `dark:` possono perdere contrasto. Rimuovere il duplicato e verificare axe su tutti
  gli stati.
- Fix: componente Dialog accessibile (portal, focus trap/restore, Esc, ARIA) oppure
  `@radix-ui/react-dialog`; CardMenu fuori dal link con tastiera e azioni per ruolo; resizer
  accessibile; `aria-label` sulle icone; login con focus username, alert live, selettori
  tema/lingua; axe e Playwright su dialogo, palette, login, mobile.

**P1-7. Gestione utenti e condivisione incomplete lato UI**
- `UsersCard.tsx`: manca modifica ruolo e reset password (l'API `PATCH /users/{username}` li
  supporta), l'eliminazione avviene al primo click senza `ConfirmDialog`, non impedisce di
  disabilitare/eliminare il proprio account (sessione invalidata subito dopo), non mostra
  conferma/ultimo accesso; dopo un errore non c'è feedback inline sul campo.
- `ShareDialog.tsx:59` filtra solo il proprietario: mostra e permette di selezionare anche
  utenti disabilitati. La lista utenti viene caricata con una fetch senza indicatore di
  caricamento (solo errore); manca chiusura con Escape (dipende da Dialog).
- `SettingsPage.tsx:112` mostra «API key richiesta / nessuna API key» per `auth_required`, ma
  ora il requisito riguarda account/sessione: testo fuorviante. Mostrare anche store sessioni,
  ruolo utente, scadenza sessione (`/auth/mode` restituisce `session_ttl_hours`, `store`).
- Fix: UI completa per ruolo/password/conferma disattivazione/eliminazione e autoprotezione;
  escludere/etichettare utenti disabilitati; testi corretti e test.

**P1-8. Internazionalizzazione incompleta (inglese parziale, errori sempre in italiano)**
- 48 righe visibili in 65 file TSX non usano `t()` (esempi: `AuthGate.tsx` «Verifica della
  sessione…», `ErrorBoundary.tsx`, `MeshPage.tsx`, `MeshQuality.tsx`,
  `BoundaryConditionsTable.tsx`, `FunctionObjectsCard.tsx`, `RunSettingsCard.tsx`,
  `RunMonitoring.tsx`, `LogConsole.tsx`, `ResultsScene.tsx`, `LoginPage.tsx` «Password», testi
  di `ProjectCard`/`CardMenu`, toasts, `title` e `aria-label` in `Topbar.tsx` e varie).
- Il backend restituisce ~70 messaggi `HTTPException` in italiano; `api/client.ts` costruisce
  messaggi d'errore in italiano; `formatApiError` e gli eventi WebSocket (`useCaseEvents.ts`)
  non sono localizzati: in modalità EN gli errori arrivano in italiano. Il link «Aiuto» in
  `Topbar.tsx` punta sempre a `docs/it/README.md`.
- Fix: codici errore strutturati dal backend + mappatura i18n nel client; estrarre tutte le
  stringhe JSX restanti; test i18n che fallisce su testo letterale nei componenti (o regola
  eslint); rilevamento lingua da `navigator.language` (default IT) e docs URL per lingua.

**P1-9. Accoppiamento e duplicazione delle regole**
- Whitelist solver in tre punti: `backend/app/models.py:19`, `worker/tasks.py:43`,
  `frontend/src/features/projects/Dashboard.tsx:15` + `configMapping.ts`; comandi terminale in
  `backend/app/routers/terminal.py` e `worker/tasks.py:844`; `fsutil.py` duplicato tra backend
  e worker; regole di validazione Pydantic vs `configMapping.ts` manutenute a mano.
- `Dashboard.tsx` non elenca `interFoam` (9 solver nel backend/worker, 8 nella UI; il
  consiglio solver ne cita 6); aggiungere una fonte unica (endpoint `/api/meta`, generazione
  tipi da OpenAPI, package Python condiviso `common/` montato in entrambe le immagini) e test
  di parità tra liste.
- `worker/tasks.py` (906 righe) mescola mesh, run, terminale, export e bitmap: dividere in
  moduli (`mesh_pipeline.py`, `run_pipeline.py`, `postprocessing.py`, `terminal.py`) con test
  unitari mirati.

**P1-10. Prestazioni e limiti di scala**
- `results_service.py:74` `CACHE_MAXSIZE = 1`: una sola mesh in cache globale; due utenti su
  casi diversi si alternano caricando ogni volta centinaia di MB; ogni richiesta 3D (slice,
  clip, streamlines, isosurface) ricalcola senza cache HTTP (`no-store`) e senza timeout.
  Passare a cache LRU per caso con budget di memoria configurabile, lock per chiave e
  coalescing delle richieste concorrenti; test di concorrenza/memoria.
- Layout salva `runsQ` con polling ogni 10 s anche da fermo e 3 s in run, mentre la
  WebSocket esiste solo in `RunMonitoring`; `Dashboard` lancia una query a ogni tasto (nessun
  debounce); `GeometryPage`/altri usano `useViewportStore()` senza selettore; STL grande
  parsato sul thread principale (`STLLoader`); miniatura scaricata come blob per ogni card.
  Aggiungere debounce ricerca, selettori Zustand, cache/worker per STL, timing misurato.
- Upload: massimo 2 GB per file ma nessuna quota per caso/totale disco; `save_text_file`
  accetta payload arbitrario senza limite; `list_files` cammina ricorsivamente l'intero caso;
  ZIP esclude VTK/processor ma non log giganti. Aggiungere quota per caso e disco, limite body
  middleware, cleanup TTL schedulato (non solo all'avvio) e rispetto dei job in coda (P0-4).
- `count_cases`/`list_cases`/`find_case_for_job` O(n) cartelle/JSON: vedi P1-2.

#### P2 — Medi (completezza, verificabilità, documentazione, polish)

**P2-1. Funzionalità dichiarate ma incomplete/timide**
- `interFoam` è in `ALLOWED_SOLVERS`/template backend ma non è selezionabile dalla UI (lista
  solver Dashboard e consigli non lo includono; nessuna UI per frazioni/alpha/`setFields`).
  Decidere: esporlo con campi dedicati + test, oppure rimuoverlo dalla whitelist finché non è
  completo.
- `GeometryUpload.tsx:110` dichiara «STL, OBJ, STEP, VTK», ma l'analisi/riparazione backend
  gestisce solo STL (`allowed_geometry_extensions` default `.stl,.obj,.vtk,.vtp`; nessun
  parser STEP). Correggere il testo o implementare una conversione STEP (richiede una
  dipendenza CAD, oggi assente).
- GPU: `Dockerfile.gpu` esiste ma è dichiarato sperimentale («non costruita né eseguita»),
  fisso a Ubuntu 22.04/CUDA 13.5 mentre il worker normale è Ubuntu 26.04/Python 3.15; non
  compila cfMesh; `Dockerfile.gpu` e `Dockerfile` costruiscono OGL/OpenFOAM con script remoti
  non pinnati; `scripts/gpu_benchmark.py` non è mai stato eseguito. Aggiungere test/benchmark
  su macchina GPU, allineare base image, pinnare commit/dipendenze, documentare che senza
  immagine GPU il solver con `cuda` non parte.
- `RunsTable` non ha percentuale di avanzamento (backend restituisce solo step); mostrare
  iterazione/tempo dai residui o stimare la percentuale, evitare `progress: 0` fisso in
  `api/runs.ts`.
- Manca cambio password self-service, recupero admin se tutti gli account sono disabilitati
  (oggi serve editare `users.json` a mano), audit log di login/creazioni/cancellazioni/
  condivisioni, stato worker/queue/disk nella pagina Impostazioni.

**P2-2. Documentazione non allineata al codice**
- `docs/it/ARCHITECTURE.md` e `docs/en/ARCHITECTURE.md` dicono `python:3.12-slim`, worker
  `Ubuntu 22.04`, pin `vtk==9.3.1`/`pyvista==0.43.2`, ma i file reali sono
  `backend/Dockerfile` (`python:3.15-slim`, `node:26-slim`), `worker/Dockerfile`
  (`ubuntu:26.04`), requirements `vtk==9.7.2`/`pyvista==0.49.3`; la mappa security parla solo
  di API key, non di sessioni/ruoli; manca la configurazione Celery divisa e il nuovo flusso
  upload/file API. Aggiornare entrambe le lingue e aggiungere un test/check di coerenza
  minimo (versione Python/immagini/pin letti dai file reali o revisione obbligatoria in PR).
- `README.md:68` dice cfMesh «not in the worker image yet», `docs/it/README.md:34` dice che
  l'immagine non compila cfMesh, ma `worker/Dockerfile` lo compila e `docs/it/README.md:293`
  dice «cfMesh è supportato end-to-end»; allineare una sola verità. Verificare anche
  `TUTORIAL.md`, screenshot in `docs/images` e le voci su GPU/interFoam.
- `ROADMAP.md` è arrivato a ~100 KB con sezioni storiche e percentuali superate: mantenere in
  cima un indice e lo stato corrente (questo §11), spostare i cicli chiusi in un archivio
  (`docs/archive/ROADMAP-*.md`) o compattarli in una tabella.
- `docs/it/DEPLOY.md`/`docs/en/DEPLOY.md`: aggiungere procedura di backup/ripristino di
  `users.json`, rotazione `API_KEY`, revoca sessioni, limiti del rate limit dietro proxy.

**P2-3. Test e CI da rafforzare**
- Backend: copertura 88% con soglia 80%; `sessions.py` 70% e `security.py` 76% sono i file
  più scoperti. Alzare la soglia a 86% e aggiungere test per P0/P1 (file API, ultimo admin,
  upload atomico, coda, cleanup 403, header di sicurezza, sessione disabilitata/revoca,
  Celery scaduto, `find_case_for_job`).
- Integrazione OpenFOAM: oggi copre blockMesh/snappy + simpleFoam + VTK reale; mancano
  cfMesh, wedge, 2D, LES/DES (WALE/kOmegaSSTDES/SpalartAllmarasDES), interFoam, buoyant,
  rho*, pimple/MPI decompose/reconstruct. Aggiungere una matrice smoke (casi piccoli, timeout
  brevi) e fallire se i test vengono saltati in CI.
- E2E: 5 test con `AUTH_MODE=off`; aggiungere login/logout, creazione utente, ruoli,
  condivisione, ultimo admin, upload, dialogo con Escape/focus trap, mobile 390 px; axe su
  login, dialoghi, palette, menu progetto, tema scuro e inglese.
- Frontend: i 384 test sono un punto forte; aggiungere test per i bug P1 (persistence error,
  dialog accessibile, UsersCard/ShareDialog, LoginPage focus) mantenendo le soglie.
- Qualità Python: manca typecheck (mypy/pyright) e `ruff format --check`; dipendenze con
  range (`numpy>=2,<2.3` backend vs `>=2.5.5,<2.6` worker) senza lock unico; valutare
  `pip-compile`/hash lock e audit anche sulle PR (oggi `audit` solo schedule/manual).
- CI Docker: l'immagine worker (OpenFOAM + cfMesh) è costruita solo su push `main`; un errore
  di build cfMesh arriva su main prima di essere visto. Aggiungere build notturna/PR con cache
  o almeno smoke sul Dockerfile worker; testare `docker-compose.gpu.yml` su runner GPU
  dedicato o marcarlo chiaramente non verificato.

**P2-4. UX e polish minori**
- `CommandPalette.tsx:53`: «Nuovo Progetto» naviga solo a `/projects` invece di aprire il
  modale; «Avvia Simulazione» naviga a `/runs` senza avviare; implementare azioni reali o
  rinominare le voci.
- Dashboard: input di ricerca senza `aria-label`/`label`, vista griglia/lista non persistita,
  nessun ordinamento; ProjectCard: azioni non filtrate per proprietà; `ConfirmDialog` titolo
  hardcoded con nome progetto non tradotto.
- `ErrorBoundary` è montato solo attorno all'`<Outlet>` del progetto: un errore in Dashboard,
  Settings, Login o CommandPalette non è catturato; aggiungere boundary globale e pagina 404.
- Caricamenti/errori: `AuthGate` cattura qualsiasi errore di `/auth/session` come anonimo e
  lascia `required=false` (offline apre l'app invece di mostrare «server non raggiungibile»);
  mostrare stato offline con retry; timeout/abort per richieste lunghe; gestione 403/404
  uniforme con empty state contestuali.
- `files.py` accetta upload di estensioni arbitrarie in qualunque sottocartella (solo
  `.stl/.obj` sono filtrati); decidere policy per estensione/cartella e validare `config.json`
  anche via upload.
- Risultati: `validate`/`results` e analisi geometria sono sync in threadpool; con file grandi
  servono timeout e messaggi di errore; aggiungere indicatore di caricamento per campo/time.
- Nota positiva da mantenere: non introdurre nuove dipendenze senza necessità; il bundle
  iniziale è già lazy (~443 kB JS / 146 kB gzip) e le route pesanti sono separate.

---

### 11.4 Piano di lavoro consigliato (ordine, file, criteri di done)

#### Onda 0 — P0, da fare subito (stima 1–2 giorni)
| ID | Intervento | File principali | Test / Done |
|---|---|---|---|
| 0.1 | Proteggere metadati nel file API | `backend/app/routers/files.py`, `backend/app/security.py` | shared user 403 su PUT/DELETE/upload `case.json`; `config.json` non sovrascrivibile via upload; test esistenti verdi |
| 0.2 | Fix ultimo admin | `backend/app/users.py`, `backend/app/routers/users.py` | 422 su disable/demote/delete ultimo admin; 200 con bootstrap o secondo admin; test con e senza `AUTH_PASSWORD` |
| 0.3 | Upload atomico | `backend/app/routers/files.py` | upload interrotto/413 conserva il file vecchio; nessun `.part` residuo; test dimensione |
| 0.4 | Prenotazione job in coda | `backend/app/routers/jobs.py`, `backend/app/routers/cases.py`, `worker/tasks.py`, `worker/case_lock.py` | secondo job/delete/edit/cleanup durante coda → 409; il worker riprende il lease; test con worker simulato |
| 0.5 | Cleanup solo admin | `backend/app/routers/cases.py` | utente standard → 403; admin → 200; test |

#### Onda 1 — P1 sicurezza, robustezza, UX (stima 4–7 giorni)
| ID | Intervento | File principali | Test / Done |
|---|---|---|---|
| 1.1 | Celery unico + persistenza stato run | `backend/app/celery_app.py`, `worker/tasks.py`, `backend/app/routers/jobs.py`, `backend/app/case_series.py` | `acks_late` attivo nel worker; run oltre 24 h mostrano stato reale; delete di run scaduta funziona; riconciliazione all'avvio; test meta mancante |
| 1.2 | Cache Redis/utenti + indice job/casi | `backend/app/sessions.py`, `backend/app/users.py`, `backend/app/security.py`, `backend/app/routers/cases.py` | nessun `PING`/lettura `users.json` per richiesta; `find_case_for_job` O(1); invalidazione su scrittura; benchmark prima/dopo registrato |
| 1.3 | Hardening auth/prod | `backend/app/main.py`, `sessions.py`, `security.py`, `users.py`, `routers/auth.py`, `config.py` | header di sicurezza presenti; `users.json` corrotto non apre l'app; sessione utente disabilitato non autenticata; cambio password revoca sessioni; test rate limit proxy; check produzione completo |
| 1.4 | Autosave/idratazione robusti | `frontend/src/hooks/useProjectPersistence.ts`, `stores/wizardStore.ts` | errore caricamento mostra retry e non sovrascrive; salvataggio ha retry/indicatore; flush su pagehide; cambio progetto rapido non perde dati; test |
| 1.5 | Errori progetto + passi reali | `frontend/src/components/layout/ProjectLayout.tsx`, `features/projects/*` | 403/404/rete mostrano errore e retry; stato passi derivato da config/mesh/file/run; test |
| 1.6 | Dialoghi/menu/resizer accessibili | `components/ui/Dialog.tsx`, `ConfirmDialog.tsx`, `ProjectCard.tsx`, `ProjectLayout.tsx`, `Topbar.tsx`, `GeometryUpload.tsx`, `LoginPage.tsx` | focus trap/restore, Escape, `role=dialog`/`aria-modal`, menu con frecce, resizer con tastiera, label su icone; test axe su dialoghi/login/mobile |
| 1.7 | UI utenti e condivisione completa | `features/settings/UsersCard.tsx`, `SettingsPage.tsx`, `components/layout/ShareDialog.tsx`, `api/users.ts` | modifica ruolo/reset password; conferma eliminazione/disattivazione; autoprotezione; escludere disabilitati; testi auth corretti; test |
| 1.8 | i18n completo + errori strutturati | `frontend/src/i18n/index.ts`, componenti elencati in P1-8, `api/client.ts`, backend routers | nessun testo italiano hardcoded nei componenti; errori backend con codice traducibili; test i18n anti-regressione; docs URL per lingua |
| 1.9 | Contratto unico e split worker | `backend/app/models.py`, `worker/tasks.py`, `frontend/src/lib/configMapping.ts`, `Dashboard.tsx`, `terminal.py` | `/api/meta` o package condiviso; parità whitelist testata; worker diviso in moduli; test |
| 1.10 | Prestazioni risultati e limiti | `backend/app/results_service.py`, `backend/app/config.py`, `files.py`, `Dashboard.tsx` | cache LRU per caso con budget; quota upload/caso; debounce ricerca; test concorrenza/memoria; tempi misurati |

#### Onda 2 — P2 completezza, verifica, documentazione (stima 4–8 giorni)
| ID | Intervento | File principali | Test / Done |
|---|---|---|---|
| 2.1 | Matrice OpenFOAM reale | `backend/tests/integration/*`, `.github/workflows/ci.yml` | test smoke per blockMesh/2D/wedge/snappy/cfMesh/LES/DES/interFoam/buoyant/rho/pimple+MPI; nessuno skip ingiustificato |
| 2.2 | E2E autenticazione e accessibilità | `frontend/e2e/*`, `playwright.config.ts` | login/logout, ruoli, condivisione, upload, dialoghi, mobile; axe su login/dialoghi/palette |
| 2.3 | Documentazione allineata | `docs/it|en/ARCHITECTURE.md`, `README.md`, `docs/it|en/README.md`, `DEPLOY.md`, `TUTORIAL.md` | versioni immagini/requisiti coerenti con i file reali; cfMesh senza contraddizioni; backup/ripristino utenti |
| 2.4 | GPU verificata o declassata | `worker/Dockerfile.gpu`, `docker-compose.gpu.yml`, `scripts/gpu_benchmark.py`, `docs` | build su runner GPU; benchmark `none` vs `omp` vs `cuda` riportato nel roadmap; altrimenti etichettare chiaramente come non supportata e non mostrarla di default |
| 2.5 | Completezza funzioni dichiarate | `backend/app/models.py`, `frontend/src/features/...`, `GeometryUpload.tsx` | decisione esplicita su interFoam e STEP; UI coerente; test |
| 2.6 | Osservabilità e manutenzione | `main.py`, `celery_app.py`, `worker/tasks.py`, docs | `/health` con worker/queue/disk; log strutturato con request id; audit log admin; pulizia TTL schedulata; migrazioni schema `case.json` |
| 2.7 | Qualità Python e dipendenze | requirements, CI | mypy/pyright, ruff format check, lock dipendenze, audit anche su PR |

### 11.5 Rischi e decisioni aperte

1. **Persistenza**: filesystem + JSON è semplice e trasparente, ma senza indice e migrazioni
   non regge >100 casi / multiutente intenso. Decisione consigliata: mantenere i file OpenFOAM
   su disco ma spostare metadati (casi, run, utenti, condivisioni) in SQLite con transazioni
   e indici; Redis resta per lock/eventi/sessioni. Se si resta su JSON, servono lock di
   processo, indice rigenerabile e schema version obbligatorio.
2. **Duplicazione voluta**: le whitelist duplicate sono una difesa in profondità utile, ma
   vanno generate da un'unica sorgente o testate per parità; non lasciare tre copie manuali.
3. **Priorità**: P0-1/P0-2/P0-4 sono bloccanti per un deploy multiutente; P1-1/P1-2 sono i
   prossimi per stabilità nel tempo e costo per richiesta. La GPU e interFoam non devono
   bloccare la chiusura dei P0.
4. **Verifica reale**: tutto ciò che riguarda Docker, OpenFOAM, cfMesh e GPU va verificato su
   macchina con Docker/GPU; questa VM non li esegue. Non dichiarare risolto un punto P2-1/P2-4
   senza build e run reali.

### 11.6 Stato aggiornato

- **Complessivo: 80%** (da 94% «funzionale» dei cicli precedenti; il calo è dovuto ai criteri
  più severi, non a regressioni di feature).
- **Demo single-user / flusso CFD**: ~89% — usabile end-to-end con OpenFOAM reale su macchina
  Docker; restano i P0/P1 di robustezza.
- **Pronto per produzione multiutente**: ~74% — dopo Onda 0 + 1.3 + 1.6 + 1.8 si sale
  ragionevolmente a ~88–90%; dopo Onda 2 a ~94–95%.
- **Scala / affidabilità su macchina condivisa**: ~66% — servono Onda 1.2/1.10 e 2.6.

Prossimo ciclo consigliato: **Onda 0 completa** + **1.1 (Celery/stato run)** + **1.4/1.5/1.6**
(autosave, errori progetto, dialoghi accessibili), con test di regressione per ogni P0/P1.

---

## 12° ciclo — Chiusura dei cinque P0 dell'audit (16/12/2026)

I cinque problemi bloccanti della sezione 11.3 (P0-1 … P0-5) sono stati corretti nel codice:

- **P0-1** `files.py`: `case.json` non è più scrivibile/caricabile/cancellabile dal file API (403);
  `config.json` non è più caricabile via upload (400); resta solo `PUT .../text/config.json` con
  validazione `CaseConfig`.
- **P0-2** `users.py`: controllo dell'ultimo admin sullo stato in memoria, copre disable e declassazione,
  conta il bootstrap quando non oscurato; 422 se resterebbe zero admin attivi.
- **P0-3** `files.py`: upload su file temporaneo con `fsync`, permessi preservati e `os.replace` atomico;
  un upload fallito non distrugge il file precedente e non lascia file temporanei.
- **P0-4** `jobs.py` + `terminal.py` + `worker/case_lock.py`: marcatore `queued` su `lock:case:<id>` per
  tutti i job accodati (run, mesh, terminale), sostituito dal token del worker all'avvio; il caso resta
  occupato finché il job non parte. Cancel ed errore di dispatch rilasciano il marcatore; TTL di sicurezza
  di un'ora.
- **P0-5** `cases.py`: `POST /api/cases/cleanup` richiede ruolo `admin`.

Test di regressione aggiunti in `test_files.py`, `test_jobs.py`, `test_users_roles.py`. Suite backend:
294 passati, 5 saltati.

---

## 13° ciclo — P1-1 e P1-2 senza VM di laboratorio (17/12/2026)

Sono stati chiusi i due P1 che non richiedono OpenFOAM/Docker/GPU:

- **P1-1 — configurazione Celery unica e storico run persistente**
  - `worker/tasks.py` allinea esplicitamente la configurazione Celery a `backend/app/celery_app.py`:
    `task_acks_late=True`, `task_time_limit`/`task_soft_time_limit`, `worker_prefetch_multiplier=1`,
    serializzatore JSON, `task_track_started=True` e `result_expires` configurabile (default 7 giorni,
    `RESULT_EXPIRES_SECONDS` nel worker e `result_expires_seconds` in `Settings`).
  - il worker scrive in `case.json` della run `status`, `finished_at` e `error` alla conclusione
    (`completed`/`failed`/`cancelled`, compreso il cancel cooperativo); anche il cancel di un job in coda
    aggiorna subito lo storico.
  - `GET /api/jobs/case/{id}/runs` usa lo stato terminale persistito quando il result backend Redis è
    scaduto o assente. All'avvio `reconcile_run_history()` copia i meta Celery terminali in `case.json`
    e segna `failed` le run perse (senza meta e senza lock), senza toccare job in coda o in corso.
  - `DELETE /api/jobs/case/{id}/runs/{run_id}` elimina anche run scadute con meta Redis `PENDING`
    stantio, ma rifiuta ancora run attive o in coda.
- **P1-2 — meno lavoro Redis e utenti per richiesta**
  - `sessions.py`: client Redis modulo-level con pool e PING con cache di 5 s; `jobs.py` riusa un client
    per URL; `/api/health` usa lo stesso client.
  - `users.py`: cache di `users.json` invalidata da mtime/size/inode e aggiornata a ogni scrittura;
    sessione e controllo ruoli non rileggono più il file a ogni richiesta.
  - indice Redis hash `job:case-index` scritto da `record_run`, letto in O(1) da
    `security.find_case_for_job` e rimosso con `delete_run`; se manca, fallback alla scansione dei
    `case.json` con ripopolamento dell'indice.
- **Test**: nuovi test in `backend/tests/test_jobs.py`, `test_auth.py`, `test_users_roles.py`,
  `worker/tests/test_tasks.py`.
- **Misure**: micro-benchmark locale (100 richieste `GET /api/cases/` autenticate, utenti reali e
  fakeredis): prima 100 PING Redis e 100 riletture di `users.json` (~0,32 s); dopo 0 PING e 0 letture
  disco di `users.json` (~0,26–0,29 s). Il tempo include l'overhead di TestClient: il dato utile è il
  numero di operazioni evitate.
- **Suite**: backend 305 passati / 5 saltati; worker 106 passati / 1 saltato; ruff pulito sui file
  modificati.
- **Non verificato qui**: worker reale con Redis/Celery, build Docker, OpenFOAM/GPU. Gli altri P1
  (hardening auth/prod, autosave UI, accessibilità, i18n) restano aperti.

---

## 14° ciclo — Race case.json e indice metadati per list_cases (17/12/2026)

- Lock su file (`case_json_lock`) attorno a ogni read-modify-write di `case.json`
  (API e worker), rientrante nello stesso thread.
- Cache dei metadati per caso con invalidazione per stat in `routers/cases.py`.
- Indice Redis `case:metadata-index` con ricostruzione di fallback.
- Test: `test_list_cases_cache_avoids_repeated_disk_reads`,
  `test_list_cases_cache_reloads_when_case_changes`.
- Suite: backend 307 passati/5 saltati; worker 106 passati/1 saltato; ruff pulito.

---

