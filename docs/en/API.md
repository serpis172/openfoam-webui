# API reference

Everything is served by the FastAPI app under `/api`. Interactive
OpenAPI docs are available at `/docs`.

## Authentication

Two mechanisms, both accepted by every `/api` route except `/api/health`
and `/api/auth/*`:

| Mechanism | How | Typical use |
|---|---|---|
| Session cookie | `POST /api/auth/login` sets an `HttpOnly`, `SameSite=Lax` cookie | the web UI |
| API key | header `X-API-Key: <API_KEY>` | scripts, CI |

If neither `AUTH_PASSWORD`/`AUTH_PASSWORD_HASH` nor `API_KEY` is set, the
API is open (development only). `GET /api/auth/mode` tells a client which
case it is in before it draws a login form.

```bash
curl -s http://localhost:8000/api/auth/mode
# {"required":true,"username":"admin","session_ttl_hours":12,"store":"redis"}

curl -s -c cookies.txt -X POST http://localhost:8000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"..."}'

curl -s -b cookies.txt http://localhost:8000/api/cases/
```

Errors are JSON with a `detail` string (FastAPI validation errors put a
list inside `detail`; the frontend formats it). Status codes used:
`400` invalid configuration, `401` unauthenticated, `403` disabled
feature, `404` missing case/file/job, `409` conflict (job in progress,
run still running), `413` payload too large, `429` too many login
attempts, `500` unexpected error (the real detail is logged, the response
is generic).

## Health and auth

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | `{status, app, version}`, public |
| GET | `/api/auth/mode` | `{required, username, session_ttl_hours, store}` |
| POST | `/api/auth/login` | `{username, password}` → sets cookie; `409` if no credentials configured, `429` rate-limited |
| POST | `/api/auth/logout` | revokes the session server-side and clears the cookie |
| GET | `/api/auth/session` | always `200`: `{authenticated, username, expires_at, required, now}` |

## Cases

| Method | Path | Body / query | Notes |
|---|---|---|---|
| POST | `/api/cases/` | `{name, solver, description}` | writes `case.json` and a default `config.json`; returns the same shape as `GET /{id}` |
| GET | `/api/cases/` | `q`, `solver`, `page`, `size` | `{items, total, page, size}` |
| GET | `/api/cases/{id}` | – | `{meta, config, config_error}`; a broken `config.json` returns `config_error` instead of a 500 |
| DELETE | `/api/cases/{id}` | – | removes the whole case directory |
| POST | `/api/cases/{id}/clone` | `?new_name=` | copy without run history or mesh lock |
| POST | `/api/cases/{id}/config` | full `CaseConfig` | validates and regenerates every OpenFOAM dictionary |
| POST | `/api/cases/{id}/domain-suggestion` | see below | domain proposal from the STL bounding box |
| GET | `/api/cases/{id}/geometry` | `?stl_file=` | geometry metrics: bbox, area, volume, frontal area, characteristic length, closing |
| POST | `/api/cases/{id}/geometry/repair` | `?stl_file=` | writes `<name>_repaired.stl`; returns `summary`, `before`, `after` |

### Domain suggestion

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

Response:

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

`upstream`/`downstream`/`lateral`/`vertical` are in reference lengths
(the streamwise extent of the object). Empty `stl_file` uses the first
`.stl` in `constant/triSurface`. Margins are limited to 20/50 lengths,
`cell_size` must be positive.

### Geometry analysis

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

`frontal_area` is the silhouette projected on the y-z plane: exact for a
closed surface, an over-estimate for an open one (and `advice` says so).
`closed` is `null` when the geometry exceeds ~400k triangles and the
per-edge check is skipped to save memory.

`POST /api/cases/{id}/geometry/repair` welds coincident vertices, drops
degenerate and duplicate triangles, and orients normals **per connected
component**: the summary reports `components` and `inverted_components`, and
each disconnected solid with a negative volume is flipped on its own. It
**does not fill holes**: those remain counted in `after.boundary_edges`.

## Files

| Method | Path | Notes |
|---|---|---|
| GET | `/api/files/{id}/list` | `{case_id, files:[{path, size}]}` |
| POST | `/api/files/{id}/upload/{rel_path}` | multipart `file`; streamed in 1 MB chunks; extension checked for `constant/triSurface` |
| GET | `/api/files/{id}/download/{rel_path}` | raw file |
| DELETE | `/api/files/{id}/delete/{rel_path}` | refuses to delete the case root |
| GET | `/api/files/{id}/text/{rel_path}` | `{path, content}`, max 2 MB |
| PUT | `/api/files/{id}/text/{rel_path}` | `{content}`, max 2 MB |
| GET | `/api/files/{id}/download-all` | ZIP of the case, deleted from the temp dir after the response |

All paths go through `safe_join`: `..` cannot escape the case directory.

## Jobs

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/jobs/run` | `{case_id, processors?}` | re-validates `config.json`, queues `tasks.run_openfoam_case` |
| POST | `/api/jobs/mesh` | `{case_id, processors?}` | queues `tasks.generate_mesh_only` |
| GET | `/api/jobs/{job_id}` | – | raw Celery state: `{job_id, state, info}` |
| GET | `/api/jobs/case/{id}/runs` | – | run history with live status, current step, duration |
| POST | `/api/jobs/{job_id}/cancel` | – | sets the Redis cancel flag and revokes a queued task; the worker kills the process group |
| DELETE | `/api/jobs/case/{id}/runs/{job_id}` | – | removes the history entry (files are kept); `409` while running |
| GET | `/api/jobs/case/{id}/residuals` | – | `{case_id, residuals:{field:[…]}}` |
| GET | `/api/jobs/case/{id}/logs` | – | `{logs:[{name, size, tail:[…100 lines]}]}` |
| GET | `/api/jobs/case/{id}/log/{log_name}` | `?tail=200` | tail of a single log |
| GET | `/api/jobs/case/{id}/vtk` | – | `{files:[{path, name, size, modified}]}` for every `VTK/**/*.vt*` |
| GET | `/api/jobs/case/{id}/export/forces.csv` | – | forces/moments time series |
| GET | `/api/jobs/case/{id}/export/residuals.csv` | – | residuals per sample |
| GET | `/api/jobs/case/{id}/report` | – | `postProcessing/report.json` (full run) |
| GET | `/api/jobs/case/{id}/mesh-report` | – | `postProcessing/mesh_report.json` (also after a mesh-only job) |
| GET | `/api/jobs/case/{id}/thumbnail` | – | `postProcessing/thumbnail.png` written by the worker at the end of a run; `404` when absent |
| GET | `/api/jobs/case/{id}/stream` | – | Server-Sent Events, 2 s cadence, last 3 logs × 20 lines (kept for API clients; the UI uses the WebSocket) |

`processors` overrides `mesh.processors` in `config.json` before queueing.

### CSV format

`forces.csv`

```
time,fx,fy,fz,mx,my,mz
0,1.5,0,0,0,0,1
```

The numbers are the sum of the pressure, viscous and porous
contributions; they come from the newest
`postProcessing/forces/*/forces.dat`.

`residuals.csv`

```
sample,U,p
0,0.2,0.1
1,0.02,0.01
2,0.002,
```

Fields are columns, samples are rows, missing samples are empty.

## Validation

| Method | Path | Notes |
|---|---|---|
| POST | `/api/validation/{case_id}/validate` | parses the generated dictionaries, returns `{valid, errors, warnings}`: braces, patch names in `blockMeshDict`/polyMesh, `boundaryField` coverage |

## Terminal

| Method | Path | Notes |
|---|---|---|
| GET | `/api/terminal/commands` | `{enabled, commands}` (the five allow-listed ones) |
| POST | `/api/terminal/exec` | `{case_id, command}` → `{job_id}`; `403` when `ENABLE_TERMINAL=false`, `400` for a command outside the allow-list |

The command runs as a Celery job with a 120 s timeout, through the same
`run_step` infrastructure (logging, cancellation, process group kill).
Poll `GET /api/jobs/{job_id}` for the result; the output is in
`log.terminal-<command>`.

## Live updates (WebSocket)

```
WS /api/live/case/{case_id}?token=<API_KEY>
```

- Authentication: session cookie from the handshake, or `token` as a
  query parameter for non-browser clients. Rejected with close code
  `4401`, unknown case with `4404`.
- The server pushes one `snapshot` per second:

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

- Only logs whose tail changed are included in `logs`.
- Client messages: `{"type":"ping"}` → `{"type":"pong"}`;
  `{"type":"set_tail","tail":200}` (clamped to 10–200, clears the diff
  cache so the next snapshot is complete).
- The session ends after 8 hours; the browser falls back to HTTP polling
  whenever the socket is not connected.
