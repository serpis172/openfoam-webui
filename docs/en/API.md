# API reference

> 🇮🇹 [Versione italiana](../it/API.md) · interactive docs at `/docs` (Swagger) when the API is running.

Base URL `http://localhost:8000/api`. For scripts and external clients, if `API_KEY` is set send `X-API-Key: <key>` on every HTTP request (the WebSocket accepts `{"type":"auth","api_key":"…"}` as first message). The browser never uses the header: it logs in with an HttpOnly session cookie; with `API_KEY` set an account is required (`AUTH_PASSWORD` or users created via `/api/users`).
Errors are JSON `{"detail": "…"}`; validation errors (422) list the offending fields.

## Health

| | |
|---|---|
| `GET /health` | `{status, app, version, redis, auth_required}`; no auth required. |

## Auth

| | |
|---|---|
| `GET /auth/mode` | `{required, username, session_ttl_hours, store}`: whether login is required (local account or `API_KEY`). |
| `POST /auth/login` | `{username, password}` → sets the `ofw_session` HttpOnly cookie. Rate limited (10 attempts / 5 min per IP). |
| `POST /auth/logout` | Revokes the session. |
| `GET /auth/session` | `{authenticated, username, role, expires_at, required}` for the current cookie. |
| `GET /users/` | User list (admin only): `{users:[{username, role, disabled, created_at}]}`. |
| `POST /users/` | `{username, password, role}` (admin). Password ≥ 8 characters; **409** if it exists, **422** if invalid. |
| `PATCH /users/{username}` | `{password?, role?, disabled?}` (admin). The last active admin cannot be disabled or deleted. |
| `DELETE /users/{username}` | Delete a user (admin). |

## Cases

| Method & path | Notes |
|---|---|
| `POST /cases/` | `{name, description?, solver}` → case meta (`id`, `owner`, `shared_with`). |
| `GET /cases/` | List with meta, filtered per user (admin: all; user: own and shared; legacy cases without `owner`: all). Query: `q`, `solver`, `status`, `updated_after`, `page`, `size`. |
| `GET /cases/{id}` | Meta + `config`. |
| `PATCH /cases/{id}` | `{name?, description?}`. **409** if a job runs. |
| `GET /cases/{id}/patches` | Available mesh patches for this case (used by the UI for BC selection). |
| `POST /cases/{id}/config` | Body `CaseConfig`. Generates all dictionaries. **409** if a job runs, **422** if invalid. |
| `PUT /cases/{id}/share` | `{users:[username]}`: replaces the users the case is shared with (owner/admin only). A shared user can view and use the case; only the owner/admin renames, deletes and shares it. |
| `POST /cases/{id}/clone?new_name=` | Copy without run history (owned by the creator). |
| `DELETE /cases/{id}` | 409 if a job runs. |

## Files

| | |
|---|---|
| `GET /files/{id}/list?prefix=` | `{files:[{path,size}]}`; `prefix` limits to a sub-folder. |
| `POST /files/{id}/upload/{path}` | multipart `file`; extension/size limits apply. **409** if a job runs. |
| `GET /files/{id}/download/{path}` · `GET /files/{id}/download-all` | File / ZIP. |
| `GET|PUT /files/{id}/text/{path}` | Read / write text (`{content}`). Writing answers **409** if a job runs (`ui_state.json` excluded: never read by OpenFOAM). |
| `DELETE /files/{id}/delete/{path}` | **409** if a job runs. |

## Geometry

`POST /geometry/{id}/analyze` — body `{stl_file, velocity=10, nu=1.5e-5, target_yplus=1, repair=false}`.
With `repair=true` the STL is rewritten in place, so it answers **409** while a job runs; read-only analysis stays available.
Response (abridged):

```json
{ "repair": {"applied": false, "watertight_before": true, "watertight_after": true, "actions": []},
  "metrics": {"characteristic_length": 1.0, "frontal_area": 0.78, "watertight": true, "bounding_box": {"min": [], "max": []}},
  "flow": {"reynolds": 666666, "regime": "turbulent", "turbulence_model": "kOmegaSST",
           "first_cell_height_yplus1": 3.4e-5, "suggested_first_layer_thickness": 3.4e-5},
  "suggested": {"domain_min": [], "domain_max": [], "location_in_mesh": [], "cells": [], "surface_refinement": 4, "blockage_ratio": 0.02},
  "warnings": [] }
```

## Jobs

| | |
|---|---|
| `POST /jobs/mesh` · `POST /jobs/run` | `{case_id, processors?}` → `{job_id, case_id}`. **409** busy · **422** invalid `config.json` · **404** · **429** more than `JOB_RATE_LIMIT_PER_MINUTE` launches on the same case in one minute. |
| `GET /jobs/{job_id}` | Celery state + `cancelled` (true when the run was stopped by an explicit cancel). |
| `POST /jobs/{job_id}/cancel` | Cooperative cancel: sets `cancel:<job>`; the worker stops the process group and records `cancelled:<job>`. |
| `DELETE /jobs/case/{id}/runs/{run_id}` | Removes a finished run from the history (not the case files). **404** unknown run · **409** while the run is queued or running. |
| `GET /jobs/case/{id}/runs` | Run history with mapped status: `queued, preparing, meshing, running, postprocessing, completed, failed, cancelled`. A cancelled run ends in Celery `FAILURE`, the `cancelled` status comes from the worker's marker. |
| `GET /jobs/case/{id}/residuals` | `{residuals: {field: [initial residuals…]}}`. |
| `GET /jobs/case/{id}/logs?tail=` | `{logs: [{name, size, tail}]}`, last lines of every `log.*` file. |
| `GET /jobs/case/{id}/log/{name}?tail=&q=` | Tail of one log. With `q` only the matching lines (case-insensitive) inside the scanned tail, plus `matches` and `scanned`. |
| `GET /jobs/case/{id}/log/{name}/download` | Whole log file (the viewer shows only the tail). |
| `GET /jobs/case/{id}/forces?velocity=&area=&rho=&chord=&drag_axis=&lift_axis=&moment_axis=` | `{reference, samples, series: [{time, cd, cl, cm, fx…mz}], center_of_pressure, balance}`. Coefficients use `0.5·ρ·V²·A`; `center_of_pressure = (F × M)/|F|²`; `balance` is the residual moment about that point (roll about the force axis). References default to the case `physics`/`forces` settings. **422** invalid axis or non-positive area/chord. |
| `GET /jobs/case/{id}/mesh-report` · `/report` | JSON reports. `mesh_valid=false` + `quality_issues` for unusable meshes. |

**2D mesh:** `mesh.dimension = "2d"` is accepted only with `mesh.mesh_type = "blockMesh"`, which creates the `front` and `back` patches of type `empty`. With `snappyHexMesh` or `cfMesh` the configuration is rejected (**422**) with a message that says why: those meshers do not create those patches and the solver would fail at once.

### WebSocket `/jobs/case/{id}/ws`

1. Connect. If `API_KEY` is set, send **first** `{"type":"auth","api_key":"…"}` (closes with 4401 otherwise).
2. Receive `{"type":"snapshot","residuals":{…},"logs":[{name,tail}]}` then events:

| `type` | Payload |
|---|---|
| `step` | `{step, state: started\|done\|failed, returncode?}` |
| `log` | `{step, lines: string[]}` (batches ≤ 200 lines, every ~0.5 s) |
| `residuals` | `{step, values: {field: number[]}}` — new points only |
| `mesh` | `{mesh_valid}` |
| `done` | `{status: "completed"}` |

Close codes: 4404 case not found, 4401 bad key, 4400 bad id, 1011 Redis unavailable.

## Validation

| | |
|---|---|
| `POST /validation/{id}/validate` | Checks required dictionaries, balanced braces, boundary names shared by `blockMeshDict` and `0/U`→`0/p`, mesh presence (warning). → `{valid, errors[], warnings[]}`; **404** if the case does not exist. |

## Results

All take optional `time` (index from `/times`; default last).

| | |
|---|---|
| `GET /results/{id}/times` | `{times:[{index,time,file}]}` |
| `GET /results/{id}/fields` | bounds, cell count, fields with `min/max` (vectors by magnitude). |
| `GET /results/{id}/surface` | Boundary surface (binary). |
| `GET /results/{id}/slice?normal=x\|y\|z&position=0..1` | Cut plane (binary). |
| `GET /results/{id}/clip?normal=&position=&invert=` | Clipped volume surface (binary). |
| `GET /results/{id}/streamlines?seeds=2..30` | Lines (binary). |
| `GET /results/{id}/isosurface?field=&value=` | Iso-surface (binary); 422 outside range. |

### Binary format OFB1

`"OFB1"` (4 bytes) · `header_len` u32 LE · JSON header (padded to 4 bytes) · buffers.
Header: `{kind: "surface"|"lines", n_points, n_indices, buffers:{name:{offset,length,type:"f32"|"u32"}}, fields:{name:{buffer,min,max}}}`.
Buffers: `positions` (f32 ×3), `indices` (u32; triangles or line segments), `f:<field>` (f32 per point). Reference
decoders: `backend/app/results_service.py::decode` (Python), `frontend/src/lib/ofb.ts` (TypeScript).

## Terminal (disabled by default)

`GET /terminal/commands`, `POST /terminal/exec` — whitelisted commands only; needs `ENABLE_TERMINAL=true`.


## Turbulence and mesh

- `physics.turbulence` accepts `kOmegaSST`, `kEpsilon`, `SpalartAllmaras`, `realizableKE`, `RNGkEpsilon`, `WALE`, `Smagorinsky` (LES), `kOmegaSSTDES`, `SpalartAllmarasDES` (DES). LES and DES write `simulationType LES` with `LESModel` and the required fields (`nut`, plus `k`/`omega` or `nuTilda`).
- `mesh.dimension` accepts `3d`, `2d` (blockMesh only, `front`/`back` empty patches) and `wedge` (blockMesh only, 5° axisymmetric sector around the x axis, `front`/`back` wedge patches).
