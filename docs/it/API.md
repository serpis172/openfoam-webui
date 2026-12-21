# Riferimento API

> 🇬🇧 [English version](../en/API.md) · [Manuale](README.md) · [Tutorial](TUTORIAL.md) · [Architettura](ARCHITECTURE.md) · [Deploy](DEPLOY.md) · [Changelog](../../CHANGELOG.md)

Base URL: `http://localhost:8000/api`. Con lo stack avviato, la documentazione
interattiva (OpenAPI) è su `/docs`; in produzione (`APP_ENV=production`)
`/docs` e `/openapi.json` sono chiusi.

Tutte le rotte tranne `/api/health` e `/api/auth/*` richiedono l'autenticazione:

* **Browser** — login con cookie di sessione `ofweb_session` (HttpOnly,
  `SameSite=Lax`, `Secure` con `SESSION_COOKIE_SECURE=true`). La UI usa solo il
  cookie; la chiave API non viene mai inclusa nel bundle JavaScript.
* **Script e CI** — header `X-API-Key: <API_KEY>` su ogni richiesta HTTP. La
  WebSocket accetta come **primo messaggio** `{"type":"auth","api_key":"…"}`.
* Senza `API_KEY` e senza account configurati l'API è aperta: è pensata solo
  per lo sviluppo locale.

## Indice

1. [Formato degli errori](#formato-degli-errori)
2. [CSRF e rate limit](#csrf-e-rate-limit)
3. [Salute e metadati](#salute-e-metadati)
4. [Autenticazione e utenti](#autenticazione-e-utenti)
5. [Casi](#casi)
6. [Geometria](#geometria-analisi-con-riparazione)
7. [File](#file)
8. [Job e risultati della simulazione](#job-e-risultati-della-simulazione)
9. [WebSocket](#websocket-apijobscaseidws)
10. [Validazione](#validazione)
11. [Risultati](#risultati)
12. [Formato binario OFB1](#formato-binario-ofb1)
13. [Controllo servizi](#controllo-servizi)
14. [Terminale](#terminale-disattivato-di-default)

## Formato degli errori

Ogni errore HTTP ha lo stesso corpo JSON:

```json
{
  "detail": "Quota di archiviazione del caso superata",
  "message": "Quota di archiviazione del caso superata",
  "code": "storage.quota_exceeded",
  "params": {}
}
```

* `detail` e `message` contengono lo stesso testo (italiano, per compatibilità
  con i client esistenti); `code` è stabile e indipendente dalla lingua.
* Il frontend traduce **ogni** codice emesso dal backend tramite
  `frontend/src/lib/apiErrors.ts` (italiano e inglese); la parità fra codici
  emessi e traduzioni è verificata da `backend/tests/test_error_codes.py`. Per
  un codice sconosciuto mostra il `detail` italiano.
* `params` porta i valori utili alla UI (per esempio `retry_after` nel rate
  limit, `patches` quando una boundary condition cita una patch inesistente).
* Gli errori di validazione Pydantic rispondono **422** con
  `{"detail": [{loc, msg, type}, …]}` e il campo `errors` non è ripetuto.

Codici stabili emessi dal backend, raggruppati per area:

* **Autenticazione e utenti**: `auth.required`, `auth.not_configured`,
  `auth.invalid_credentials`, `auth.rate_limited`, `auth.disabled`,
  `auth.session_revoked`, `admin.required`, `csrf.blocked`, `user.exists`,
  `user.not_found`.
* **Casi e configurazione**: `case.not_found`, `case.forbidden`,
  `case.forbidden_owner`, `case.busy`, `case.exists`, `case.invalid_id`,
  `case.json.missing`, `case.max_reached`, `config.invalid`, `config.missing`,
  `config.readonly`, `template.invalid`, `validation.error`.
* **File e geometria**: `file.not_found`, `file.too_large`, `file.invalid`,
  `file.invalid_path`, `file.readonly`, `file.unreadable`,
  `storage.quota_exceeded`, `path.invalid`, `geometry.extension`,
  `geometry.invalid`, `geometry.not_found`.
* **Job, run e risultati**: `job.forbidden`, `job.rate_limited`, `run.not_found`,
  `run.running`, `run.archive_missing`, `run.archive_unreadable`,
  `export.not_found`, `log.not_found`, `forces.invalid_reference`,
  `forces.invalid_axis`, `results.not_found`, `results.invalid`,
  `terminal.disabled`, `terminal.forbidden`.
* **Controllo servizi**: `system.control_unavailable`,
  `system.control_failed`.
* **Generici**: `error` (500 con messaggio generico; lo stack trace resta nei
  log del server).

Lo spazio disco non genera un codice di errore: `GET /api/health` espone
`disk.low_space` (vero sotto `MIN_FREE_MB`) e `disk.writable` false rende
`status: degraded`.

Codici HTTP usati di frequente: **400** richiesta non valida, **401**
autenticazione mancante o scaduta, **403** accesso negato o CSRF, **404** caso,
file o run inesistente, **409** caso occupato da un job o conflitto, **413**
file oltre `MAX_UPLOAD_MB`, **422** configurazione o parametri non validi,
**429** rate limit (`Retry-After` in secondi), **507** quota di archiviazione
superata.

### CSRF e rate limit

Con `CSRF_ENABLED=true` (default) le richieste mutanti (`POST`, `PUT`, `PATCH`,
`DELETE`) devono avere `Origin`/`Sec-Fetch-Site` coerenti con l'host oppure il
token doppio: cookie `ofweb_csrf` e header `X-CSRF-Token` con lo stesso valore.
Il browser lo fa da solo dopo il login; per gli script basta `X-API-Key`.

Il login è limitato per combinazione **IP + username** con backoff
progressivo. Dietro un reverse proxy configura `TRUSTED_PROXIES` (IP o CIDR):
solo se la connessione arriva da un proxy fidato l'API usa `X-Forwarded-For`
per ottenere l'IP reale del client.

## Salute e metadati

| Metodo e percorso | Descrizione |
|---|---|
| `GET /api/health` | Nessuna autenticazione. `{status, app, version, redis, worker, queue, disk, auth_required}`: `redis` è booleano, `worker` è `true` se almeno un worker Celery risponde al ping, `queue` è la lunghezza della coda Celery (o `null`), `disk` è `{free_mb, total_mb, used_percent, writable, low_space}` (o `null`), `auth_required` dice se serve un login o una chiave. `writable` è l'esito di una scrittura di prova in `DATA_ROOT`, `low_space` è vero sotto `MIN_FREE_MB` (default 1024); `status` diventa `degraded` se il volume non è scrivibile. |
| `GET /api/meta` | Contratto unico per la UI: `{solvers[], terminal_commands[], geometry_extensions[], patch_rules{base[], two_d[], stl_meshers[]}}`. |
| `GET /api/meta/resources` | Monitoraggio risorse della macchina: `{timestamp, cpu, memory, gpus[], disk}`. `cpu` contiene `total_percent`, `core_count`, `physical_cpus`, `cores[{id, package, percent}]`, `packages[{id, percent, core_count, cores, temperature_c, power_w}]`, `temperature_c`, `power_w`; `memory` contiene `total_mb`, `used_mb`, `percent`, swap e temperatura se esposta; `gpus[]` contiene `name`, `utilization_percent`, `memory_used_mb`, `memory_total_mb`, `temperature_c`, `power_w` (NVIDIA da `nvidia-smi`, AMD da sysfs); `disk` è lo spazio di `DATA_ROOT`. I valori non disponibili sono `null`. |

## Autenticazione e utenti

| Metodo e percorso | Descrizione |
|---|---|
| `GET /api/auth/mode` | `{required, username, session_ttl_hours, store}`. `required` è vero se `API_KEY` è impostata o esiste almeno un account; `store` indica il deposito delle sessioni (`redis` oppure `memory`, fallback in memoria quando Redis non è disponibile). Gli utenti sono sempre in `DATA_ROOT/users.json`. |
| `POST /api/auth/login` | `{username, password}`. Imposta i cookie `ofweb_session` e `ofweb_csrf` e risponde `{authenticated, username, role, expires_at}`. **401** `auth.invalid_credentials`, **429** `auth.rate_limited` con `Retry-After`, **409** `auth.not_configured` se non esiste alcuna password. |
| `POST /api/auth/logout` | Revoca la sessione in Redis e cancella i cookie. |
| `GET /api/auth/session` | Sempre **200**: `{authenticated, username, role, expires_at, required}`. Se l'account è stato disattivato, eliminato o la password è cambiata, `authenticated` è `false`. |
| `GET /api/users/` | Solo amministratori. `{users: [{username, role, disabled, created_at}]}`. |
| `GET /api/users/directory` | Autenticati. Elenco minimo per la condivisione dei casi: `{users: [{username, role}]}` con i soli utenti attivi. |
| `POST /api/users/` | Solo amministratori. `{username, password, role}`; password di almeno 8 caratteri, ruolo `admin` o `user`. **409** `user.exists`, **422** dati non validi. |
| `PATCH /api/users/{username}` | Solo amministratori. `{password?, role?, disabled?}`. L'ultimo amministratore attivo non può essere disattivato o declassato. Cambio password, ruolo o disattivazione incrementano `auth_version` e revocano tutte le sessioni di quell'utente. |
| `DELETE /api/users/{username}` | Solo amministratori. **409** se è l'ultimo amministratore attivo. |

I ruoli sono due: `admin` vede e gestisce tutti i casi e gli utenti; `user`
vede i propri casi e quelli condivisi con lui. Un caso senza `owner` (creato
prima dei ruoli) è visibile a tutti e modificabile solo dagli amministratori.
Solo il proprietario o un amministratore possono rinominare, condividere ed
eliminare un caso; un utente condiviso può usarlo (file, configurazione, job).

## Casi

| Metodo e percorso | Descrizione |
|---|---|
| `POST /api/cases/` | `{name, description?, solver, template?}` → metadati del caso (`id`, `owner`, `shared_with`, ...). Crea `case.json` e una configurazione iniziale. **422** se il solver non è in whitelist. |
| `GET /api/cases/` | Elenco filtrato per accesso (admin: tutti; user: propri e condivisi; casi legacy senza owner: tutti). Query: `q`, `solver`, `status`, `updated_after`, `page`, `size`. |
| `GET /api/cases/summary` | Riepilogo per la Dashboard: `{total, running: [{case_id, case_name, run_id, kind, status, step, started_at}]}`. Una sola risposta: totale dei progetti visibili e prime 10 run non concluse (stato live da Redis, run con esito persistito escluse). |
| `GET /api/cases/{id}` | Metadati del caso più `config` (quest'ultima è `null` se manca `config.json`). |
| `PATCH /api/cases/{id}` | `{name?, description?}`. Solo proprietario o admin; **409** se un job è in corso. |
| `DELETE /api/cases/{id}` | Elimina il caso e i suoi file. Solo proprietario o admin; **409** se un job è in corso. |
| `GET /api/cases/{id}/patches` | Nomi delle patch disponibili per la scelta delle boundary condition (dalla mesh o dai dizionari generati). |
| `POST /api/cases/{id}/config` | Corpo `CaseConfig`. Valida tutto con Pydantic, genera `system/`, `constant/` e `0/`, rilegge ogni dizionario con foamlib e riallinea il solver in `case.json`. **409** se un job è in corso, **422** `config.invalid` se non valido. |
| `PUT /api/cases/{id}/share` | `{users: [username]}`: sostituisce l'elenco degli utenti con cui il caso è condiviso. Solo proprietario o admin. **404** `user.not_found` se un nome non esiste. |
| `POST /api/cases/{id}/clone?new_name=` | Copia il caso senza storico run, risultati VTK e cartelle `processor*`; il clone appartiene a chi lo crea. |
| `POST /api/cases/cleanup?ttl_days=` | Solo amministratori. Accoda il task worker `tasks.cleanup_old_cases` (con `ttl_days` se indicato) e risponde `{status: "queued", task_id, ttl_days}`. La pulizia dei casi vecchi resta nel worker. |
| `GET /api/cases/{id}/geometry?stl_file=` | Statistiche dell'STL (bounding box, lunghezza caratteristica, chiusura della superficie, unità sospette). Se `stl_file` è vuoto usa il primo STL del caso. |
| `POST /api/cases/{id}/geometry/repair?stl_file=` | Scrive `<nome>_repaired.stl` accanto all'originale (non lo sovrascrive), saldando vertici, rimuovendo triangoli degeneri e riallineando le normali; i buchi restano segnalati. |
| `POST /api/cases/{id}/domain-suggestion` | `{stl_file?, upstream, downstream, lateral, vertical, cell_size?}` (margini in lunghezze di riferimento, limiti 0–20 o 0–50) → dominio suggerito (`min`/`max` interi: floor per il minimo, ceil per il massimo) e `locationInMesh` sicuro. |

### Geometria (analisi con riparazione)

`POST /api/geometry/{id}/analyze` — body `{stl_file, velocity=10, nu=1.5e-5, target_yplus=1, repair=false}`.
Con `repair=true` l'STL viene riscritto sul posto (conservando l'originale in
`constant/triSurface/.original/`), quindi la richiesta è bloccata con **409**
se un job è in corso; la sola analisi resta permessa.

`POST /api/geometry/{id}/scale` — body `{stl_file, factor}` con `factor > 0`
(es. `0.001` per convertire millimetri in metri). Riscala l'STL sul posto,
conserva l'originale in `constant/triSurface/.original/` e risponde con le
metriche aggiornate (`analysis` e gli stessi campi di `analyse_stl`). **409**
se un job è in corso, **422** `geometry.invalid` per un fattore non valido.

`POST /api/geometry/{id}/transform` — body `{stl_file, translate=[x,y,z], rotate=[x,y,z]}`:
sposta l'STL sul posto (traslazione in metri) e lo ruota di `rotate` gradi attorno
al centro della bounding box (rotazioni X, poi Y, poi Z). Conserva l'originale in
`constant/triSurface/.original/` e risponde con `{case_id, stl_file, translation,
rotation, backup, analysis, ...metriche}`. **409** se un job è in corso, **422**
`geometry.invalid` se un vettore non ha 3 componenti finite, **404** se l'STL manca.

```json
{
  "repair": {"applied": false, "watertight_before": true, "watertight_after": true, "actions": []},
  "metrics": {"characteristic_length": 1.0, "frontal_area": 0.78, "watertight": true,
              "bounding_box": {"min": [], "max": []}},
  "flow": {"reynolds": 666666, "regime": "turbulent", "turbulence_model": "kOmegaSST",
           "first_cell_height_yplus1": 3.4e-5, "suggested_first_layer_thickness": 3.4e-5},
  "suggested": {"domain_min": [], "domain_max": [], "location_in_mesh": [],
                "cells": [], "surface_refinement": 4, "blockage_ratio": 0.02},
  "warnings": []
}
```

## File

| Metodo e percorso | Descrizione |
|---|---|
| `GET /api/files/{id}/list` | `{files: [{path, size}]}`. Query: `prefix` (sottocartella), `exclude` (prefisso o pattern da escludere), `depth` (0 = tutto, altrimenti profondità massima). |
| `POST /api/files/{id}/upload/{path}` | Multipart con campo `file`. Scrittura atomica (file temporaneo + rename), lock del caso per tutta la durata, **409** se un job è in corso, **413** `file.too_large`, **507** `storage.quota_exceeded` (quota per caso `MAX_CASE_STORAGE_MB` o totale `MAX_TOTAL_STORAGE_MB`). Per le estensioni geometriche vale `ALLOWED_GEOMETRY_EXTENSIONS`. |
| `GET /api/files/{id}/download/{path}` | Scarica un file del caso. |
| `DELETE /api/files/{id}/delete/{path}` | Elimina file o sottocartella;**403** per `case.json`, **409** se un job è in corso. |
| `GET /api/files/{id}/text/{path}` | Legge un file di testo (`{content}`). |
| `PUT /api/files/{id}/text/{path}` | Scrive un file di testo (`{content}`). Se il file è `config.json` viene validato prima di scrivere (**422** se non valido). **409** se un job è in corso, tranne `ui_state.json` che OpenFOAM non legge mai. File oltre il limite dell'editor → **413** `file.too_large`. |
| `GET /api/files/{id}/download-all` | ZIP del caso in streaming. Restano fuori `VTK/`, `processor*/` e le miniature `postProcessing/thumb_*`. |

## Job e risultati della simulazione

| Metodo e percorso | Descrizione |
|---|---|
| `POST /api/jobs/mesh` · `POST /api/jobs/run` | `{case_id, processors?}` (1–64) → `{job_id, case_id}`. **409** se il caso è occupato o prenotato in coda, **422** `config.invalid`, **429** oltre `JOB_RATE_LIMIT_PER_MINUTE` avvii nello stesso minuto. |
| `GET /api/jobs/{job_id}` | Stato Celery (`PENDING`, `STARTED`, `RETRY`, `SUCCESS`, `FAILURE`, `REVOKED`) più `info` (step, codice di uscita, errore), `cancelled`, `kind` (`mesh`/`run`), `log_tail` (ultime 40 righe di `log.<step>`) e `worker_online` (`true`/`false` quando `queued`, `null` altrimenti; esegue il ping dei worker Celery). |
| `POST /api/jobs/{job_id}/cancel` | Annullamento cooperativo: imposta `cancel:<job>`; il worker termina il process group e registra `cancelled:<job>`. |
| `GET /api/jobs/case/{id}/runs` | Storico run con stato mappato: `queued`, `preparing`, `meshing`, `running`, `postprocessing`, `completed`, `failed`, `cancelled`. Lo stato terminale è anche persistito in `case.json`, quindi sopravvive alla scadenza del result backend. |
| `DELETE /api/jobs/case/{id}/runs/{run_id}` | Rimuove una run conclusa dallo storico (non tocca i file del caso). **404** run sconosciuta, **409** se in coda o in corso. |
| `GET /api/jobs/case/{id}/residuals` | `{residuals: {campo: [residui iniziali…]}}` dal log del solver. |
| `GET /api/jobs/case/{id}/logs?tail=` | `{logs: [{name, size, tail}]}`: ultime righe di ogni `log.*` (default 100). |
| `GET /api/jobs/case/{id}/log/{log_name}?tail=&q=` | Coda di un log. Con `q` restituisce solo le righe che contengono la stringa (case-insensitive) dentro la coda analizzata, con `matches` e `scanned`. |
| `GET /api/jobs/case/{id}/log/{log_name}/download` | Scarica il log intero. |
| `GET /api/jobs/case/{id}/export/{kind}.csv` | CSV scaricabile: `kind` = `forces` oppure `residuals`. **404** per altri valori. |
| `GET /api/jobs/case/{id}/forces` | Coefficienti nel tempo. Query: `velocity`, `area`, `rho`, `chord`, `drag_axis`, `lift_axis`, `moment_axis`. Senza parametri espliciti: `velocity` e `rho` dal caso, `area` = area frontale e `chord` = lunghezza caratteristica dell'STL del caso (fallback **1.0** se la geometria non è disponibile). → `{reference, samples, series: [{time, cd, cl, cm, fx…mz}], center_of_pressure, balance}`. Con forza risultante nulla il centro di pressione è `null`. **422** per assi non validi (`forces.invalid_axis`) o area/corda non positive (`forces.invalid_reference`). |
| `GET /api/jobs/case/{id}/compare?run_a=&run_b=` | Confronto tra due run archiviate in `postProcessing/runs/<job_id>.json`: residui e forze pronti per i grafici. **404** `run.not_found` se una run non esiste, `run.archive_missing` se manca l'archivio, `run.archive_unreadable` se non è leggibile. |
| `GET /api/jobs/case/{id}/report` | Report JSON dell'ultima run (o `report: null` se non ancora prodotta). |
| `GET /api/jobs/case/{id}/mesh-report` | Report JSON della mesh (`cells`, `max_non_orthogonality`, `mesh_valid`, `quality_issues`). |
| `GET /api/jobs/case/{id}/report/export` | Report PDF del caso: mesh, boundary condition, residui e Cd/Cl/Cm (stessi riferimenti di default di `/forces`: config del caso e STL, fallback 1.0). |

Endpoint presenti nell'API ma **API-only** (scelta della Fase B: restano
disponibili, documentati e coperti da test, senza un consumatore nella UI):
`POST /api/cases/{id}/geometry/repair`, `POST /api/cases/{id}/domain-suggestion`,
`GET /api/cases/{id}/patches`, `POST /api/validation/{id}/validate`,
`GET /api/jobs/case/{id}/export/{kind}.csv`, `GET /api/jobs/case/{id}/report`,
`/api/terminal/*`. `GET /api/cases/{id}/geometry` invece è usato dalla scheda
Forze e dai riferimenti di `report/export`. La riparazione via API diretta
prende il lock di scrittura del caso (**409** `case.busy` se gira un job), dove
il pulsante **Ripara** della UI passa da `POST /api/geometry/{id}/analyze` con
`repair=true`. La UI calcola internamente dominio suggerito, elenco patch ed
export CSV. L'elenco aggiornato è nel §17.3 del `ROADMAP.md`.

**Mesh 2D e wedge:** `mesh.dimension = "2d"` e `"wedge"` sono accettati solo con
`mesh.mesh_type = "blockMesh"` (patch `front`/`back` di tipo `empty` o
`wedge`). Con `snappyHexMesh` o `cfMesh` la configurazione viene rifiutata con
**422** e un messaggio che spiega il motivo.

**Boundary condition:** l'editor accetta i tipi restituiti da `/api/meta`
(`patch_rules`); `cyclic` non è offerto perché richiede `neighbourPatch` e una
patch inesistente viene rifiutata con **422** e `params.patches`.

### WebSocket `/api/jobs/case/{id}/ws`

La WebSocket sostituisce il vecchio polling SSE: gli eventi arrivano dal
worker su Redis Pub/Sub e sono inoltrati al client appena pubblicati.

```mermaid
sequenceDiagram
  autonumber
  participant C as Browser / script
  participant A as API
  participant R as Redis
  C->>A: connessione + cookie ofweb_session (o primo messaggio auth)
  A-->>C: snapshot {residuals, logs}
  A->>R: subscribe case:<id>:events
  loop durante il job
    R-->>A: evento worker (step/log/residuals/mesh/done)
    A-->>C: evento JSON
    A-->>C: ping ogni 20 s
    C-->>A: pong
  end
  Note over A,C: nessun messaggio per 60 s → chiusura 4408, reconnect con backoff
```

1. Connettiti. Il browser manda il cookie di sessione; per script, se
   `API_KEY` è impostata, invia **per primo**
   `{"type":"auth","api_key":"…"}` (altrimenti chiusura **4401**). Un utente
   senza accesso al caso viene chiuso con **4400**.
2. Ricevi `{"type":"snapshot","residuals":{…},"logs":[{name,tail}]}` e poi:

| `type` | Payload |
|---|---|
| `step` | `{step, state: started\|done\|failed, returncode?}` |
| `log` | `{step, lines: string[]}` (blocchi ≤ 200 righe, ogni ~0,5 s) |
| `residuals` | `{step, values: {campo: number[]}}` — solo i punti nuovi |
| `mesh` | `{mesh_valid}` |
| `done` | `{status: "completed"}` |

Heartbeat applicativo: il server invia `{"type":"ping"}` ogni 20 s e il
client risponde `{"type":"pong"}`; se non arriva alcun messaggio entro 60 s
la socket viene chiusa con **4408** e il client si riconnette con backoff.

Codici di chiusura: **4404** caso inesistente, **4401** chiave errata, **4400**
id non valido o accesso negato, **4408** heartbeat scaduto, **1011** Redis non
disponibile.

## Validazione

| Metodo e percorso | Descrizione |
|---|---|
| `POST /api/validation/{id}/validate` | Controlla i dizionari obbligatori, le graffe bilanciate, le boundary condivise tra `blockMeshDict` e `0/U`–`0/p` e la presenza della mesh (warning). → `{valid, errors[], warnings[]}`; **404** se il caso non esiste. |

## Risultati

Tutti gli endpoint accettano `time` opzionale (indice da `/times`, default
l'ultimo). La cache delle mesh è LRU con limite di voci
(`RESULTS_CACHE_MAX_ENTRIES`) e di memoria (`RESULTS_CACHE_BUDGET_MB`).

| Metodo e percorso | Descrizione |
|---|---|
| `GET /api/results/{id}/times` | `{times: [{index, time, file}]}`. |
| `GET /api/results/{id}/fields` | `bounds`, `n_cells`, campi con `min/max` (vettori secondo il modulo). Tra i campi ci sono i derivati calcolati dal server: `p_total` (`p + 0.5*rho*|U|²`), `vorticity` (dal gradiente di `U`) e l'alias `wall_heat_flux` se il solver esporta `wallHeatFlux`. |
| `GET /api/results/{id}/surface` | Superficie di bordo (binario OFB1). |
| `GET /api/results/{id}/slice?normal=x\|y\|z&position=0..1` | Piano di taglio (binario). |
| `GET /api/results/{id}/clip?normal=&position=&invert=` | Superficie del volume tagliato (binario). |
| `GET /api/results/{id}/streamlines?seeds=2..30&max_length=` | Linee di flusso (binario). |
| `GET /api/results/{id}/isosurface?field=&value=` | Isosuperficie (binario); **422** se `value` è fuori range o il campo non esiste. |

### Formato binario OFB1

`"OFB1"` (4 byte) · `header_len` u32 LE · header JSON (allineato a 4 byte) ·
buffer. Header: `{kind: "surface"|"lines", n_points, n_indices,
buffers: {nome: {offset, length, type: "f32"|"u32"}}, fields: {nome: {buffer,
min, max}}}`. Buffer: `positions` (f32 × 3), `indices` (u32; triangoli o
segmenti), `f:<campo>` (f32 per punto). Decoder di riferimento:
`backend/app/results_service.py::decode` (Python) e
`frontend/src/lib/ofb.ts` (TypeScript).

## Controllo servizi

| Metodo e percorso | Descrizione |
|---|---|
| `POST /api/system/restart` | Solo amministratori. Riavvia tutti i container del progetto Compose (worker, Redis, API/frontend) tramite il socket Docker. Risponde `{status: "restarting", services}`. **403** `admin.required`; **503** `system.control_unavailable` se `WEBUI_CONTROL_ENABLED=false` o manca il socket; **503** `system.control_failed` se Docker non risponde o non trova container. Il socket Docker è equivalente a root sull'host: vedi [Deploy](DEPLOY.md). |
| `POST /api/system/stop` | Solo amministratori. Ferma i container Compose senza cancellare volumi né dati. Risponde `{status: "stopping", services}`. Stessi codici di errore di `/restart`. |

## Terminale (disattivato di default)

| Metodo e percorso | Descrizione |
|---|---|
| `GET /api/terminal/commands` | `{enabled, commands}`: elenco dei comandi consentiti. |
| `POST /api/terminal/exec` | `{case_id, command}`. Richiede `ENABLE_TERMINAL=true`, altrimenti **403**; comando fuori whitelist → **400**. Accoda un job Celery come mesh/run e risponde `{case_id, command, job_id}`: lo stato si segue con `GET /api/jobs/{job_id}`. |
