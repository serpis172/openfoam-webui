# Riferimento API

> 🇬🇧 [English version](../en/API.md) · documentazione interattiva su `/docs` (Swagger) quando l'API è attiva.

URL base `http://localhost:8000/api`. Per script e client esterni, se `API_KEY` è impostata invia `X-API-Key: <chiave>` a ogni richiesta HTTP (la WebSocket accetta `{"type":"auth","api_key":"…"}` come primo messaggio). Il browser non usa l'header: fa login con cookie di sessione HttpOnly; con `API_KEY` impostata serve un account (`AUTH_PASSWORD` o utenti creati da `/api/users`).
Gli errori sono JSON `{"detail": "…"}`; gli errori di validazione (422) elencano i campi errati.

## Health

| | |
|---|---|
| `GET /health` | `{status, app, version, redis, auth_required}`; nessuna autenticazione richiesta. |

## Autenticazione

| | |
|---|---|
| `GET /auth/mode` | `{required, username, session_ttl_hours, store}`: se serve il login (account locale o `API_KEY`). |
| `POST /auth/login` | `{username, password}` → imposta il cookie `ofw_session` HttpOnly. Rate limit (10 tentativi / 5 min per IP). |
| `POST /auth/logout` | Revoca la sessione. |
| `GET /auth/session` | `{authenticated, username, role, expires_at, required}` per il cookie corrente. |
| `GET /users/` | Elenco utenti (solo admin): `{users:[{username, role, disabled, created_at}]}`. |
| `POST /users/` | `{username, password, role}` (admin). Password ≥ 8 caratteri; **409** se esiste, **422** se non valido. |
| `PATCH /users/{username}` | `{password?, role?, disabled?}` (admin). Non si può disattivare/eliminare l'ultimo admin attivo. |
| `DELETE /users/{username}` | Elimina un utente (admin). |

## Casi

| Method & path | Notes |
|---|---|
| `POST /cases/` | `{name, description?, solver}` → meta del caso (`id`, `owner`, `shared_with`). |
| `GET /cases/` | Elenco con meta, filtrato per utente (admin: tutti; utente: propri e condivisi; casi legacy senza `owner`: tutti). Query: `q`, `solver`, `status`, `updated_after`, `page`, `size`. |
| `GET /cases/{id}` | Meta + `config`. |
| `PATCH /cases/{id}` | `{name?, description?}`. **409** se un job è in corso. |
| `GET /cases/{id}/patches` | Patch della mesh disponibili per questo caso (usate dalla UI per la scelta delle BC). |
| `POST /cases/{id}/config` | Body `CaseConfig`. Genera tutti i dizionari. **409** se un job è in corso, **422** se non valido. |
| `PUT /cases/{id}/share` | `{users:[username]}`: sostituisce gli utenti con cui il caso è condiviso (solo proprietario/admin). Un utente condiviso vede e usa il caso; solo il proprietario/admin rinomina, elimina e condivide. |
| `POST /cases/{id}/clone?new_name=` | Copia senza storico run (il clone appartiene a chi lo crea). |
| `DELETE /cases/{id}` | 409 se un job è in corso. |

## File

| | |
|---|---|
| `GET /files/{id}/list?prefix=` | `{files:[{path,size}]}`; `prefix` limita a una sottocartella. |
| `POST /files/{id}/upload/{path}` | multipart `file`; si applicano i limiti di estensione/dimensione. **409** se un job è in corso. |
| `GET /files/{id}/download/{path}` · `GET /files/{id}/download-all` | File / ZIP. |
| `GET|PUT /files/{id}/text/{path}` | Legge / scrive testo (`{content}`). La scrittura risponde **409** se un job è in corso (`ui_state.json` escluso: OpenFOAM non lo legge). |
| `DELETE /files/{id}/delete/{path}` | **409** se un job è in corso. |

## Geometria

`POST /geometry/{id}/analyze` — body `{stl_file, velocity=10, nu=1.5e-5, target_yplus=1, repair=false}`.
Con `repair=true` l'STL viene riscritto in place, quindi risponde **409** se un job è in corso; la sola analisi resta disponibile.
Risposta (abbreviata):

```json
{ "repair": {"applied": false, "watertight_before": true, "watertight_after": true, "actions": []},
  "metrics": {"characteristic_length": 1.0, "frontal_area": 0.78, "watertight": true, "bounding_box": {"min": [], "max": []}},
  "flow": {"reynolds": 666666, "regime": "turbulent", "turbulence_model": "kOmegaSST",
           "first_cell_height_yplus1": 3.4e-5, "suggested_first_layer_thickness": 3.4e-5},
  "suggested": {"domain_min": [], "domain_max": [], "location_in_mesh": [], "cells": [], "surface_refinement": 4, "blockage_ratio": 0.02},
  "warnings": [] }
```

## Job

| | |
|---|---|
| `POST /jobs/mesh` · `POST /jobs/run` | `{case_id, processors?}` → `{job_id, case_id}`. **409** occupato · **422** `config.json` non valido · **404** · **429** oltre `JOB_RATE_LIMIT_PER_MINUTE` avvii sullo stesso caso in un minuto. |
| `GET /jobs/{job_id}` | Stato Celery + `cancelled` (true se la run è stata fermata da un cancel esplicito). |
| `POST /jobs/{job_id}/cancel` | Annullamento cooperativo: imposta `cancel:<job>`; il worker ferma il process group e registra `cancelled:<job>`. |
| `DELETE /jobs/case/{id}/runs/{run_id}` | Rimuove una run conclusa dallo storico (non i file del caso). **404** run sconosciuta · **409** se la run è in coda o in corso. |
| `GET /jobs/case/{id}/runs` | Storico run con stato mappato: `queued, preparing, meshing, running, postprocessing, completed, failed, cancelled`. Una run annullata chiude in Celery `FAILURE`: lo stato `cancelled` viene dal marcatore del worker. |
| `GET /jobs/case/{id}/residuals` | `{residuals: {field: [initial residuals…]}}`. |
| `GET /jobs/case/{id}/logs?tail=` | `{logs: [{name, size, tail}]}`, ultime righe di ogni file `log.*`. |
| `GET /jobs/case/{id}/log/{name}?tail=&q=` | Coda di un log. Con `q` solo le righe che contengono la stringa (maiuscole/minuscole ignorate) nella coda esaminata, più `matches` e `scanned`. |
| `GET /jobs/case/{id}/log/{name}/download` | File di log intero (il viewer mostra solo la coda). |
| `GET /jobs/case/{id}/forces?velocity=&area=&rho=&chord=&drag_axis=&lift_axis=&moment_axis=` | `{reference, samples, series: [{time, cd, cl, cm, fx…mz}], center_of_pressure, balance}`. Coefficienti con `0,5·ρ·V²·A`; `center_of_pressure = (F × M)/|F|²`; `balance` è il momento residuo rispetto a quel punto (rollio attorno all'asse della forza). I riferimenti vengono da `physics`/`forces` del caso. **422** asse non valido o area/corda non positive. |
| `GET /jobs/case/{id}/mesh-report` · `/report` | Report JSON. `mesh_valid=false` + `quality_issues` per mesh inutilizzabili. |

**Mesh 2D:** `mesh.dimension = "2d"` è accettato solo con `mesh.mesh_type = "blockMesh"`, che genera i patch `front` e `back` di tipo `empty`. Con `snappyHexMesh` o `cfMesh` la configurazione viene rifiutata (**422**) con un messaggio che dice perché: quei mesher non creano quei patch e il solver fallirebbe subito.

### WebSocket `/jobs/case/{id}/ws`

1. Connettiti. Il browser manda il cookie di sessione; per script, se `API_KEY` è impostata, invia **per primo** `{"type":"auth","api_key":"…"}` (altrimenti chiusura con 4401). Un utente senza accesso al caso viene chiuso con 4400.
2. Ricevi `{"type":"snapshot","residuals":{…},"logs":[{name,tail}]}` poi gli eventi:

| `type` | Payload |
|---|---|
| `step` | `{step, state: started\|done\|failed, returncode?}` |
| `log` | `{step, lines: string[]}` (blocchi ≤ 200 righe, ogni ~0,5 s) |
| `residuals` | `{step, values: {field: number[]}}` — solo i punti nuovi |
| `mesh` | `{mesh_valid}` |
| `done` | `{status: "completed"}` |

Codici di chiusura: 4404 caso inesistente, 4401 chiave errata, 4400 id non valido, 1011 Redis non disponibile.

## Validazione

| | |
|---|---|
| `POST /validation/{id}/validate` | Controlla i dizionari obbligatori, le graffe bilanciate, le boundary condivise tra `blockMeshDict` e `0/U`→`0/p`, la presenza della mesh (warning). → `{valid, errors[], warnings[]}`; **404** se il caso non esiste. |

## Risultati

Tutti accettano `time` opzionale (indice da `/times`; default l'ultimo).

| | |
|---|---|
| `GET /results/{id}/times` | `{times:[{index,time,file}]}` |
| `GET /results/{id}/fields` | bounds, numero di celle, campi con `min/max` (vettori per modulo). |
| `GET /results/{id}/surface` | Superficie di bordo (binario). |
| `GET /results/{id}/slice?normal=x\|y\|z&position=0..1` | Piano di taglio (binario). |
| `GET /results/{id}/clip?normal=&position=&invert=` | Superficie del volume tagliato (binario). |
| `GET /results/{id}/streamlines?seeds=2..30` | Linee (binario). |
| `GET /results/{id}/isosurface?field=&value=` | Isosuperficie (binario); 422 fuori range. |

### Formato binario OFB1

`"OFB1"` (4 byte) · `header_len` u32 LE · header JSON (allineato a 4 byte) · buffer.
Header: `{kind: "surface"|"lines", n_points, n_indices, buffers:{name:{offset,length,type:"f32"|"u32"}}, fields:{name:{buffer,min,max}}}`.
Buffer: `positions` (f32 ×3), `indices` (u32; triangoli o segmenti), `f:<campo>` (f32 per punto). Decoder di riferimento: `backend/app/results_service.py::decode` (Python), `frontend/src/lib/ofb.ts` (TypeScript).

## Terminale (disattivato di default)

`GET /terminal/commands`, `POST /terminal/exec` — solo comandi in whitelist; richiede `ENABLE_TERMINAL=true`.


## Turbolenza e mesh

- `physics.turbulence` accetta `kOmegaSST`, `kEpsilon`, `SpalartAllmaras`, `realizableKE`, `RNGkEpsilon`, `WALE`, `Smagorinsky` (LES), `kOmegaSSTDES`, `SpalartAllmarasDES` (DES). LES e DES generano `simulationType LES` con `LESModel` e i campi richiesti (`nut`, più `k`/`omega` o `nuTilda`).
- `mesh.dimension` accetta `3d`, `2d` (solo blockMesh, patch `front`/`back` empty) e `wedge` (solo blockMesh, settore assialsimmetrico di 5° attorno all'asse x, patch `front`/`back` di tipo wedge).
