# Riferimento API

Tutto è servito dall'app FastAPI sotto `/api`. La documentazione OpenAPI
interattiva è su `/docs`.

## Autenticazione

Due meccanismi, entrambi accettati da ogni rotta `/api` tranne
`/api/health` e `/api/auth/*`:

| Meccanismo | Come | Uso tipico |
|---|---|---|
| Cookie di sessione | `POST /api/auth/login` imposta un cookie `HttpOnly`, `SameSite=Lax` | UI web |
| API key | header `X-API-Key: <API_KEY>` | script, CI |

Se non è impostata né `AUTH_PASSWORD`/`AUTH_PASSWORD_HASH` né `API_KEY`,
l'API è aperta (solo sviluppo). `GET /api/auth/mode` dice al client in
quale caso si trova prima di disegnare un form di login.

```bash
curl -s http://localhost:8000/api/auth/mode
# {"required":true,"username":"admin","session_ttl_hours":12,"store":"redis"}

curl -s -c cookies.txt -X POST http://localhost:8000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"..."}'

curl -s -b cookies.txt http://localhost:8000/api/cases/
```

Gli errori sono JSON con `detail` stringa (per gli errori di validazione
FastAPI `detail` è una lista; il frontend la formatta). Codici usati:
`400` configurazione non valida, `401` non autenticato, `403` funzione
disabilitata, `404` caso/file/job inesistente, `409` conflitto (job in
corso, run ancora attiva), `413` payload troppo grande, `429` troppi
tentativi di login, `500` errore inatteso (il dettaglio vero è nei log, la
risposta è generica).

## Health e autenticazione

| Metodo | Percorso | Note |
|---|---|---|
| GET | `/api/health` | `{status, app, version}`, pubblico |
| GET | `/api/auth/mode` | `{required, username, session_ttl_hours, store}` |
| POST | `/api/auth/login` | `{username, password}` → imposta il cookie; `409` se non ci sono credenziali configurate, `429` se rate-limited |
| POST | `/api/auth/logout` | revoca la sessione lato server e cancella il cookie |
| GET | `/api/auth/session` | sempre `200`: `{authenticated, username, expires_at, required, now}` |

## Casi

| Metodo | Percorso | Body / query | Note |
|---|---|---|---|
| POST | `/api/cases/` | `{name, solver, description}` | scrive `case.json` e un `config.json` di default; restituisce la stessa shape di `GET /{id}` |
| GET | `/api/cases/` | `q`, `solver`, `page`, `size` | `{items, total, page, size}` |
| GET | `/api/cases/{id}` | – | `{meta, config, config_error}`; un `config.json` rotto restituisce `config_error` invece di un 500 |
| DELETE | `/api/cases/{id}` | – | rimuove l'intera cartella del caso |
| POST | `/api/cases/{id}/clone` | `?new_name=` | copia senza storico run né mesh lock |
| POST | `/api/cases/{id}/config` | `CaseConfig` completo | valida e rigenera tutti i dizionari OpenFOAM |
| POST | `/api/cases/{id}/domain-suggestion` | vedi sotto | proposta di dominio dal bounding box dell'STL |
| GET | `/api/cases/{id}/geometry` | `?stl_file=` | metriche geometriche: bbox, area, volume, area frontale, lunghezza caratteristica, chiusura |
| POST | `/api/cases/{id}/geometry/repair` | `?stl_file=` | scrive `<nome>_repaired.stl`; restituisce `summary`, `before`, `after` |

### Proposta di dominio

```json
{
  "stl_file": "car.stl",
  "upstream": 1.0,
  "downstream": 3.0,
  "lateral": 1.0,
  "vertical": 1.0,
  "cell_size": 0.05
}
```

Risposta:

```json
{
  "case_id": "c03fe42b77b8",
  "stl_file": "car.stl",
  "bounds_min": [-0.5, -0.25, 0.0],
  "bounds_max": [0.5, 0.25, 0.3],
  "reference_length": 1.0,
  "domain_min": [-1.5, -1.25, -0.7],
  "domain_max": [3.5, 1.25, 1.3],
  "cells": [100, 50, 40],
  "cell_size": 0.05,
  "blockage_ratio": 0.0125
}
```

`upstream`/`downstream`/`lateral`/`vertical` sono in lunghezze di
riferimento (l'estensione dell'oggetto in direzione del flusso). Con
`stl_file` vuoto si usa il primo `.stl` in `constant/triSurface`. I
margini sono limitati a 20/50 lunghezze, `cell_size` deve essere positivo.

### Analisi geometrica

```bash
curl -H "X-API-Key: $API_KEY" \
  "$BASE/api/cases/$ID/geometry?stl_file=car.stl"
```

```json
{
  "case_id": "c03fe42b77b8",
  "stl_file": "car.stl",
  "triangles": 4280,
  "vertices": 2142,
  "bounds_min": [-0.5, -0.25, 0.0],
  "bounds_max": [0.5, 0.25, 0.3],
  "size": [1.0, 0.5, 0.3],
  "surface_area": 2.41,
  "volume": 0.061,
  "frontal_area": 0.15,
  "characteristic_length": 1.0,
  "degenerate_triangles": 0,
  "orientation_outward": true,
  "topology_checked": true,
  "closed": true,
  "boundary_edges": 0,
  "non_manifold_edges": 0,
  "inconsistent_edges": 0,
  "duplicate_triangles": 0,
  "advice": []
}
```

`frontal_area` è la sagoma proiettata sul piano y-z: per una superficie
chiusa è esatta, per una aperta è una stima per eccesso (e `advice` lo
dice). `closed` vale `null` quando la geometria supera ~400k triangoli e
il controllo per spigolo viene saltato per non occupare memoria.

`POST /api/cases/{id}/geometry/repair` salda i vertici coincidenti, scarta
triangoli degeneri e duplicati e orienta le normali **per componente
connessa**: il riepilogo riporta `components` e `inverted_components`, e
ogni solido disgiunto con volume negativo viene ribaltato per conto suo.
**Non tappa i buchi**: quelli restano contati in `after.boundary_edges`.

## File

| Metodo | Percorso | Note |
|---|---|---|
| GET | `/api/files/{id}/list` | `{case_id, files:[{path, size}]}` |
| POST | `/api/files/{id}/upload/{rel_path}` | multipart `file`; streaming a chunk da 1 MB; estensione controllata per `constant/triSurface` |
| GET | `/api/files/{id}/download/{rel_path}` | file grezzo |
| DELETE | `/api/files/{id}/delete/{rel_path}` | rifiuta di cancellare la radice del caso |
| GET | `/api/files/{id}/text/{rel_path}` | `{path, content}`, max 2 MB |
| PUT | `/api/files/{id}/text/{rel_path}` | `{content}`, max 2 MB |
| GET | `/api/files/{id}/download-all` | ZIP del caso, cancellato dalla cartella temporanea dopo la risposta |

Ogni percorso passa da `safe_join`: `..` non può uscire dalla cartella del
caso.

## Job

| Metodo | Percorso | Body | Note |
|---|---|---|---|
| POST | `/api/jobs/run` | `{case_id, processors?}` | rivalida `config.json`, accoda `tasks.run_openfoam_case` |
| POST | `/api/jobs/mesh` | `{case_id, processors?}` | accoda `tasks.generate_mesh_only` |
| GET | `/api/jobs/{job_id}` | – | stato Celery grezzo: `{job_id, state, info}` |
| GET | `/api/jobs/case/{id}/runs` | – | storico con stato live, step corrente, durata |
| POST | `/api/jobs/{job_id}/cancel` | – | imposta il flag di annullamento in Redis e revoca il task in coda; il worker termina il process group |
| DELETE | `/api/jobs/case/{id}/runs/{job_id}` | – | rimuove la voce dallo storico (i file restano); `409` se la run è in corso |
| GET | `/api/jobs/case/{id}/residuals` | – | `{case_id, residuals:{campo:[…]}}` |
| GET | `/api/jobs/case/{id}/logs` | – | `{logs:[{name, size, tail:[…100 righe]}]}` |
| GET | `/api/jobs/case/{id}/log/{log_name}` | `?tail=200` | coda di un singolo log |
| GET | `/api/jobs/case/{id}/vtk` | – | `{files:[{path, name, size, modified}]}` per ogni `VTK/**/*.vt*` |
| GET | `/api/jobs/case/{id}/export/forces.csv` | – | serie temporale forze/momenti |
| GET | `/api/jobs/case/{id}/export/residuals.csv` | – | residui per campione |
| GET | `/api/jobs/case/{id}/report` | – | `postProcessing/report.json` (run completa) |
| GET | `/api/jobs/case/{id}/mesh-report` | – | `postProcessing/mesh_report.json` (anche dopo un job di solo meshing) |
| GET | `/api/jobs/case/{id}/thumbnail` | – | PNG `postProcessing/thumbnail.png` scritto dal worker a fine run; `404` se assente |
| GET | `/api/jobs/case/{id}/stream` | – | Server-Sent Events, cadenza 2 s, ultimi 3 log × 20 righe (tenuto per i client API; la UI usa il WebSocket) |

`processors` sovrascrive `mesh.processors` in `config.json` prima
dell'accodamento.

### Formato CSV

`forces.csv`

```
time,fx,fy,fz,mx,my,mz
0,1.5,0,0,0,0,1
```

I numeri sono la somma dei contributi di pressione, viscoso e poroso;
provengono dal `postProcessing/forces/*/forces.dat` più recente.

`residuals.csv`

```
sample,U,p
0,0.2,0.1
1,0.02,0.01
2,0.002,
```

I campi sono colonne, i campioni righe, i campioni mancanti restano vuoti.

## Validazione

| Metodo | Percorso | Note |
|---|---|---|
| POST | `/api/validation/{case_id}/validate` | analizza i dizionari generati e restituisce `{valid, errors, warnings}`: parentesi, nomi patch in `blockMeshDict`/polyMesh, copertura del `boundaryField` |

## Terminale

| Metodo | Percorso | Note |
|---|---|---|
| GET | `/api/terminal/commands` | `{enabled, commands}` (i cinque in allow-list) |
| POST | `/api/terminal/exec` | `{case_id, command}` → `{job_id}`; `403` con `ENABLE_TERMINAL=false`, `400` per un comando fuori allow-list |

Il comando gira come job Celery con timeout di 120 s, attraverso la stessa
infrastruttura `run_step` (log, annullamento, kill del process group). Il
risultato si legge con `GET /api/jobs/{job_id}`; l'output è in
`log.terminal-<comando>`.

## Aggiornamenti live (WebSocket)

```
WS /api/live/case/{case_id}?token=<API_KEY>
```

- Autenticazione: cookie di sessione dell'handshake, oppure `token` come
  query parameter per client non browser. Rifiuto con codice `4401`,
  caso inesistente con `4404`.
- Il server invia uno `snapshot` al secondo:

```json
{
  "type": "snapshot",
  "logs": [{"name": "log.simpleFoam", "size": 5120, "tail": ["…"]}],
  "log_names": ["log.blockMesh", "log.simpleFoam"],
  "residuals": {"p": 1e-4, "U": 3e-5},
  "last_job_id": "…",
  "runs": [{"job_id": "…", "kind": "run"}],
  "server_time": "2026-11-29T10:00:00Z"
}
```

- In `logs` compaiono solo i file la cui coda è cambiata.
- Messaggi del client: `{"type":"ping"}` → `{"type":"pong"}`;
  `{"type":"set_tail","tail":200}` (limitato a 10–200, azzera la cache
  dei diff così lo snapshot successivo è completo).
- La sessione termina dopo 8 ore; il browser torna al polling HTTP ogni
  volta che il socket non è connesso.
