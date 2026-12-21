# API reference

> 🇮🇹 [Versione italiana](../it/API.md) · [Manual](README.md) · [Tutorial](TUTORIAL.md) · [Architecture](ARCHITECTURE.md) · [Deploy](DEPLOY.md) · [Changelog](../../CHANGELOG.md)

Base URL: `http://localhost:8000/api`. With the stack running, interactive
OpenAPI documentation is available at `/docs`; in production
(`APP_ENV=production`) `/docs` and `/openapi.json` are disabled.

Every route except `/api/health` and `/api/auth/*` requires authentication:

* **Browser** — session cookie `ofweb_session` (HttpOnly, `SameSite=Lax`,
  `Secure` with `SESSION_COOKIE_SECURE=true`). The UI uses only the cookie; the
  API key is never embedded in the JavaScript bundle.
* **Scripts and CI** — header `X-API-Key: <API_KEY>` on every HTTP request. The
  WebSocket accepts `{"type":"auth","api_key":"…"}` as its **first message**.
* With no `API_KEY` and no accounts configured the API is open: local
  development only.

## Table of contents

1. [Error format](#error-format)
2. [CSRF and rate limiting](#csrf-and-rate-limiting)
3. [Health and metadata](#health-and-metadata)
4. [Authentication and users](#authentication-and-users)
5. [Cases](#cases)
6. [Geometry](#geometry-analysis-with-repair)
7. [Files](#files)
8. [Jobs and simulation results](#jobs-and-simulation-results)
9. [WebSocket](#websocket-apijobscaseidws)
10. [Validation](#validation)
11. [Results](#results)
12. [Binary format OFB1](#binary-format-ofb1)
13. [Service control](#service-control)
14. [Terminal](#terminal-disabled-by-default)

## Error format

Every HTTP error uses the same JSON body:

```json
{
  "detail": "Quota di archiviazione del caso superata",
  "message": "Quota di archiviazione del caso superata",
  "code": "storage.quota_exceeded",
  "params": {}
}
```

* `detail` and `message` carry the same text (Italian, kept for backward
  compatibility); `code` is stable and language-independent.
* The frontend translates **every** code emitted by the backend through
  `frontend/src/lib/apiErrors.ts` (Italian and English); parity between emitted
  codes and translations is checked by `backend/tests/test_error_codes.py`. An
  unknown code falls back to the Italian `detail`.
* `params` carries values the UI can use (for example `retry_after` on rate
  limit, `patches` when a boundary condition names a missing patch).
* Pydantic validation errors return **422** with
  `{"detail": [{loc, msg, type}, …]}`.

Stable codes emitted by the backend, grouped by area:

* **Authentication and users**: `auth.required`, `auth.not_configured`,
  `auth.invalid_credentials`, `auth.rate_limited`, `auth.disabled`,
  `auth.session_revoked`, `admin.required`, `csrf.blocked`, `user.exists`,
  `user.not_found`.
* **Cases and configuration**: `case.not_found`, `case.forbidden`,
  `case.forbidden_owner`, `case.busy`, `case.exists`, `case.invalid_id`,
  `case.json.missing`, `case.max_reached`, `config.invalid`, `config.missing`,
  `config.readonly`, `template.invalid`, `validation.error`.
* **Files and geometry**: `file.not_found`, `file.too_large`, `file.invalid`,
  `file.invalid_path`, `file.readonly`, `file.unreadable`,
  `storage.quota_exceeded`, `path.invalid`, `geometry.extension`,
  `geometry.invalid`, `geometry.not_found`.
* **Jobs, runs and results**: `job.forbidden`, `job.rate_limited`,
  `run.not_found`, `run.running`, `run.archive_missing`,
  `run.archive_unreadable`, `export.not_found`, `log.not_found`,
  `forces.invalid_reference`, `forces.invalid_axis`, `results.not_found`,
  `results.invalid`, `terminal.disabled`, `terminal.forbidden`.
* **Service control**: `system.control_unavailable`, `system.control_failed`.
* **Generic**: `error` (500 with a generic message; the stack trace stays in the
  server logs).

Disk space does not raise an error code: `GET /api/health` exposes
`disk.low_space` (true below `MIN_FREE_MB`) and `disk.writable` false makes
`status: degraded`.

Frequent HTTP codes: **400** bad request, **401** missing or expired
authentication, **403** access denied or CSRF, **404** unknown case/file/run,
**409** case busy with a job or conflict, **413** file above `MAX_UPLOAD_MB`,
**422** invalid configuration or parameters, **429** rate limit (`Retry-After`
in seconds), **507** storage quota exceeded.

### CSRF and rate limiting

With `CSRF_ENABLED=true` (default) mutating requests (`POST`, `PUT`, `PATCH`,
`DELETE`) must carry a matching `Origin`/`Sec-Fetch-Site`, or the double-submit
token: cookie `ofweb_csrf` and header `X-CSRF-Token` with the same value. The
browser does this automatically after login; scripts can send `X-API-Key`.

Login is rate limited by **IP + username** with progressive backoff. Behind a
reverse proxy set `TRUSTED_PROXIES` (IP or CIDR): only when the connection comes
from a trusted proxy does the API read `X-Forwarded-For` to obtain the real
client IP.

## Health and metadata

| Method & path | Description |
|---|---|
| `GET /api/health` | No auth. `{status, app, version, redis, worker, queue, disk, auth_required}`: `redis` is a boolean, `worker` is `true` if at least one Celery worker answers the ping, `queue` is the Celery queue length (or `null`), `disk` is `{free_mb, total_mb, used_percent, writable, low_space}` (or `null`), `auth_required` says whether a login or key is needed. `writable` is a test write in `DATA_ROOT`, `low_space` is true below `MIN_FREE_MB` (default 1024); `status` becomes `degraded` when the volume is not writable. |
| `GET /api/meta` | Single contract for the UI: `{solvers[], terminal_commands[], geometry_extensions[], patch_rules{base[], two_d[], stl_meshers[]}}`. |
| `GET /api/meta/resources` | Machine resource monitor: `{timestamp, cpu, memory, gpus[], disk}`. `cpu` has `total_percent`, `core_count`, `physical_cpus`, `cores[{id, package, percent}]`, `packages[{id, percent, core_count, cores, temperature_c, power_w}]`, `temperature_c`, `power_w`; `memory` has `total_mb`, `used_mb`, `percent`, swap and temperature when exposed; `gpus[]` has `name`, `utilization_percent`, `memory_used_mb`, `memory_total_mb`, `temperature_c`, `power_w` (NVIDIA via `nvidia-smi`, AMD via sysfs); `disk` is `DATA_ROOT` space. Unavailable values are `null`. |

## Authentication and users

| Method & path | Description |
|---|---|
| `GET /api/auth/mode` | `{required, username, session_ttl_hours, store}`. `required` is true when `API_KEY` is set or at least one account exists; `store` reports the session store (`redis` or `memory`, the in-memory fallback when Redis is unavailable). Users always live in `DATA_ROOT/users.json`. |
| `POST /api/auth/login` | `{username, password}`. Sets the `ofweb_session` and `ofweb_csrf` cookies and returns `{authenticated, username, role, expires_at}`. **401** `auth.invalid_credentials`, **429** `auth.rate_limited` with `Retry-After`, **409** `auth.not_configured` if no password exists. |
| `POST /api/auth/logout` | Revokes the Redis session and clears the cookies. |
| `GET /api/auth/session` | Always **200**: `{authenticated, username, role, expires_at, required}`. A disabled or deleted account, or a changed password, gives `authenticated: false`. |
| `GET /api/users/` | Admins only. `{users: [{username, role, disabled, created_at}]}`. |
| `GET /api/users/directory` | Authenticated users. Minimal directory for case sharing: `{users: [{username, role}]}` with active users only. |
| `POST /api/users/` | Admins only. `{username, password, role}`; password at least 8 characters, role `admin` or `user`. **409** `user.exists`, **422** invalid data. |
| `PATCH /api/users/{username}` | Admins only. `{password?, role?, disabled?}`. The last active admin cannot be disabled or demoted. Password and role changes or disabling increase `auth_version` and revoke all sessions of that user. |
| `DELETE /api/users/{username}` | Admins only. **409** for the last active admin. |

There are two roles: `admin` sees and manages every case and user; `user` sees
their own cases and those shared with them. A case without `owner` (created
before roles existed) is visible to everyone and editable only by admins. Only
the owner or an admin can rename, share or delete a case; a shared user can use
it (files, configuration, jobs).

## Cases

| Method & path | Description |
|---|---|
| `POST /api/cases/` | `{name, description?, solver, template?}` → case metadata (`id`, `owner`, `shared_with`, ...). Creates `case.json` and an initial configuration. **422** if the solver is not whitelisted. |
| `GET /api/cases/` | List filtered by access (admin: all; user: own and shared; legacy cases without owner: all). Query: `q`, `solver`, `status`, `updated_after`, `page`, `size`. |
| `GET /api/cases/summary` | Dashboard summary: `{total, running: [{case_id, case_name, run_id, kind, status, step, started_at}]}`. One response: number of visible projects and the first 10 unfinished runs (live state from Redis; runs with a persisted outcome are skipped). |
| `GET /api/cases/{id}` | Case metadata plus `config` (`null` if `config.json` is missing). |
| `PATCH /api/cases/{id}` | `{name?, description?}`. Owner or admin only; **409** while a job runs. |
| `DELETE /api/cases/{id}` | Delete the case and its files. Owner or admin only; **409** while a job runs. |
| `GET /api/cases/{id}/patches` | Patch names available for boundary-condition selection (from the mesh or generated dictionaries). |
| `POST /api/cases/{id}/config` | Body `CaseConfig`. Validates everything with Pydantic, generates `system/`, `constant/` and `0/`, re-parses every dictionary with foamlib and realigns the solver in `case.json`. **409** while a job runs, **422** `config.invalid` if invalid. |
| `PUT /api/cases/{id}/share` | `{users: [username]}`: replaces the list of users the case is shared with. Owner or admin only. **404** `user.not_found` for an unknown name. |
| `POST /api/cases/{id}/clone?new_name=` | Copies the case without run history, VTK results and `processor*` folders; the clone belongs to its creator. |
| `POST /api/cases/cleanup?ttl_days=` | Admins only. Queues the worker task `tasks.cleanup_old_cases` (with `ttl_days` when given) and returns `{status: "queued", task_id, ttl_days}`. Cleanup of old cases runs in the worker. |
| `GET /api/cases/{id}/geometry?stl_file=` | STL statistics (bounding box, characteristic length, watertightness, suspected units). An empty `stl_file` uses the first STL in the case. |
| `POST /api/cases/{id}/geometry/repair?stl_file=` | Writes `<name>_repaired.stl` next to the original (never overwrites it), welding vertices, removing degenerate triangles and fixing normals; holes stay reported. |
| `POST /api/cases/{id}/domain-suggestion` | `{stl_file?, upstream, downstream, lateral, vertical, cell_size?}` (margins in reference lengths, limits 0–20 or 0–50) → suggested domain (`min`/`max` integer coordinates: floor for min, ceil for max) and safe `locationInMesh`. |

### Geometry (analysis with repair)

`POST /api/geometry/{id}/analyze` — body `{stl_file, velocity=10, nu=1.5e-5, target_yplus=1, repair=false}`.
With `repair=true` the STL is rewritten in place (the original is kept in
`constant/triSurface/.original/`), so the request is rejected with **409** while
a job runs; read-only analysis stays available.

`POST /api/geometry/{id}/scale` — body `{stl_file, factor}` with `factor > 0`
(e.g. `0.001` to convert millimetres to metres). Rescales the STL in place,
keeps the original in `constant/triSurface/.original/` and returns the updated
metrics (`analysis` plus the same fields as `analyse_stl`). **409** while a job
runs, **422** `geometry.invalid` for an invalid factor.

`POST /api/geometry/{id}/transform` — body `{stl_file, translate=[x,y,z], rotate=[x,y,z]}`:
moves the STL in place (translation in metres) and rotates it by `rotate` degrees
around the bounding-box centre (X, then Y, then Z). Keeps the original in
`constant/triSurface/.original/` and returns `{case_id, stl_file, translation,
rotation, backup, analysis, ...metrics}`. **409** while a job runs, **422**
`geometry.invalid` for a vector without 3 finite components, **404** if the STL is missing.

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

## Files

| Method & path | Description |
|---|---|
| `GET /api/files/{id}/list` | `{files: [{path, size}]}`. Query: `prefix` (subfolder), `exclude` (prefix or pattern to exclude), `depth` (0 = all, otherwise maximum depth). |
| `POST /api/files/{id}/upload/{path}` | Multipart with the `file` field. Atomic write (temp file + rename), case lock for the whole upload, **409** while a job runs, **413** `file.too_large`, **507** `storage.quota_exceeded` (per-case `MAX_CASE_STORAGE_MB` or total `MAX_TOTAL_STORAGE_MB`). Geometry extensions follow `ALLOWED_GEOMETRY_EXTENSIONS`. |
| `GET /api/files/{id}/download/{path}` | Download a case file. |
| `DELETE /api/files/{id}/delete/{path}` | Delete a file or subfolder; **403** for `case.json`, **409** while a job runs. |
| `GET /api/files/{id}/text/{path}` | Read a text file (`{content}`). |
| `PUT /api/files/{id}/text/{path}` | Write a text file (`{content}`). `config.json` is validated before writing (**422** if invalid). **409** while a job runs, except `ui_state.json` which OpenFOAM never reads. Files above the editor limit → **413** `file.too_large`. |
| `GET /api/files/{id}/download-all` | Streaming ZIP of the case. `VTK/`, `processor*/` and `postProcessing/thumb_*` thumbnails are excluded. |

## Jobs and simulation results

| Method & path | Description |
|---|---|
| `POST /api/jobs/mesh` · `POST /api/jobs/run` | `{case_id, processors?}` (1–64) → `{job_id, case_id}`. **409** if the case is busy or reserved in the queue, **422** `config.invalid`, **429** above `JOB_RATE_LIMIT_PER_MINUTE` launches in one minute. |
| `GET /api/jobs/{job_id}` | Celery state (`PENDING`, `STARTED`, `RETRY`, `SUCCESS`, `FAILURE`, `REVOKED`) plus `info` (step, return code, error), `cancelled`, `kind` (`mesh`/`run`), `log_tail` (last 40 lines of `log.<step>`) and `worker_online` (`true`/`false` when `queued`, `null` otherwise; probes Celery workers). |
| `POST /api/jobs/{job_id}/cancel` | Cooperative cancel: sets `cancel:<job>`; the worker stops the process group and records `cancelled:<job>`. |
| `GET /api/jobs/case/{id}/runs` | Run history with mapped status: `queued`, `preparing`, `meshing`, `running`, `postprocessing`, `completed`, `failed`, `cancelled`. The terminal state is also persisted in `case.json`, so it survives result-backend expiry. |
| `DELETE /api/jobs/case/{id}/runs/{run_id}` | Removes a finished run from the history (case files are untouched). **404** unknown run, **409** while queued or running. |
| `GET /api/jobs/case/{id}/residuals` | `{residuals: {field: [initial residuals…]}}` from the solver log. |
| `GET /api/jobs/case/{id}/logs?tail=` | `{logs: [{name, size, tail}]}`: last lines of every `log.*` file (default 100). |
| `GET /api/jobs/case/{id}/log/{log_name}?tail=&q=` | Tail of one log. With `q` only lines matching the string (case-insensitive) inside the scanned tail, plus `matches` and `scanned`. |
| `GET /api/jobs/case/{id}/log/{log_name}/download` | Download the whole log file. |
| `GET /api/jobs/case/{id}/export/{kind}.csv` | Downloadable CSV: `kind` = `forces` or `residuals`. **404** for other values. |
| `GET /api/jobs/case/{id}/forces` | Coefficients over time. Query: `velocity`, `area`, `rho`, `chord`, `drag_axis`, `lift_axis`, `moment_axis`. Without explicit parameters: `velocity` and `rho` from the case, `area` = frontal area and `chord` = characteristic length of the case STL (fallback **1.0** if geometry is unavailable). → `{reference, samples, series: [{time, cd, cl, cm, fx…mz}], center_of_pressure, balance}`. With zero resultant force the centre of pressure is `null`. **422** for invalid axes (`forces.invalid_axis`) or non-positive area/chord (`forces.invalid_reference`). |
| `GET /api/jobs/case/{id}/compare?run_a=&run_b=` | Compare two archived runs from `postProcessing/runs/<job_id>.json`: residuals and forces ready for charts. **404** `run.not_found` if a run is unknown, `run.archive_missing` if the archive is missing, `run.archive_unreadable` if it cannot be read. |
| `GET /api/jobs/case/{id}/report` | JSON report of the latest run (or `report: null` if not produced yet). |
| `GET /api/jobs/case/{id}/mesh-report` | Mesh JSON report (`cells`, `max_non_orthogonality`, `mesh_valid`, `quality_issues`). |
| `GET /api/jobs/case/{id}/report/export` | PDF report of the case: mesh, boundary conditions, residuals and Cd/Cl/Cm (same default references as `/forces`: case config and STL, fallback 1.0). |

Endpoints present in the API but **API-only** (Phase B decision: kept
available, documented and covered by tests, with no UI consumer):
`POST /api/cases/{id}/geometry/repair`, `POST /api/cases/{id}/domain-suggestion`,
`GET /api/cases/{id}/patches`, `POST /api/validation/{id}/validate`,
`GET /api/jobs/case/{id}/export/{kind}.csv`, `GET /api/jobs/case/{id}/report`,
`/api/terminal/*`. `GET /api/cases/{id}/geometry` is used by the Forces card
and by the `report/export` references. Direct API repair takes the case write
lock (**409** `case.busy` while a job runs), while the **Repair** button in the
UI goes through `POST /api/geometry/{id}/analyze` with `repair=true`. The UI
computes domain suggestion, patch list and CSV export internally. The current
list is in §17.3 of `ROADMAP.md`.

**2D and wedge meshes:** `mesh.dimension = "2d"` and `"wedge"` are accepted
only with `mesh.mesh_type = "blockMesh"` (`front`/`back` patches of type
`empty` or `wedge`). With `snappyHexMesh` or `cfMesh` the configuration is
rejected with **422** and an explanatory message.

**Boundary conditions:** the editor accepts the types returned by `/api/meta`
(`patch_rules`); `cyclic` is not offered because it needs `neighbourPatch`, and
an unknown patch is rejected with **422** and `params.patches`.

### WebSocket `/api/jobs/case/{id}/ws`

The WebSocket replaces the old SSE polling: events arrive from the worker over
Redis Pub/Sub and are forwarded to the client as soon as they are published.

```mermaid
sequenceDiagram
  autonumber
  participant C as Browser / script
  participant A as API
  participant R as Redis
  C->>A: connect + ofweb_session cookie (or first auth message)
  A-->>C: snapshot {residuals, logs}
  A->>R: subscribe case:<id>:events
  loop while the job runs
    R-->>A: worker event (step/log/residuals/mesh/done)
    A-->>C: JSON event
    A-->>C: ping every 20 s
    C-->>A: pong
  end
  Note over A,C: no message for 60 s → close 4408, reconnect with backoff
```

1. Connect. The browser sends the session cookie; for scripts, when `API_KEY`
   is set, send `{"type":"auth","api_key":"…"}` **first** (otherwise close
   **4401**). A user without access to the case is closed with **4400**.
2. Receive `{"type":"snapshot","residuals":{…},"logs":[{name,tail}]}` then:

| `type` | Payload |
|---|---|
| `step` | `{step, state: started\|done\|failed, returncode?}` |
| `log` | `{step, lines: string[]}` (batches ≤ 200 lines, every ~0.5 s) |
| `residuals` | `{step, values: {field: number[]}}` — new points only |
| `mesh` | `{mesh_valid}` |
| `done` | `{status: "completed"}` |

Application heartbeat: the server sends `{"type":"ping"}` every 20 s and the
client answers `{"type":"pong"}`; if no message arrives within 60 s the socket
is closed with **4408** and the client reconnects with backoff.

Close codes: **4404** case not found, **4401** bad key, **4400** invalid id or
access denied, **4408** heartbeat timeout, **1011** Redis unavailable.

## Validation

| Method & path | Description |
|---|---|
| `POST /api/validation/{id}/validate` | Checks required dictionaries, balanced braces, shared boundaries between `blockMeshDict` and `0/U`–`0/p`, and mesh presence (warning). → `{valid, errors[], warnings[]}`; **404** if the case does not exist. |

## Results

All endpoints accept an optional `time` (index from `/times`, default the
latest). The mesh cache is LRU with an entry limit (`RESULTS_CACHE_MAX_ENTRIES`)
and a memory budget (`RESULTS_CACHE_BUDGET_MB`).

| Method & path | Description |
|---|---|
| `GET /api/results/{id}/times` | `{times: [{index, time, file}]}`. |
| `GET /api/results/{id}/fields` | `bounds`, `n_cells`, fields with `min/max` (vectors by magnitude). Server-computed derived fields are included: `p_total` (`p + 0.5*rho*|U|²`), `vorticity` (from the gradient of `U`) and the `wall_heat_flux` alias when the solver exports `wallHeatFlux`. |
| `GET /api/results/{id}/surface` | Boundary surface (binary OFB1). |
| `GET /api/results/{id}/slice?normal=x\|y\|z&position=0..1` | Cut plane (binary). |
| `GET /api/results/{id}/clip?normal=&position=&invert=` | Clipped volume surface (binary). |
| `GET /api/results/{id}/streamlines?seeds=2..30&max_length=` | Streamlines (binary). |
| `GET /api/results/{id}/isosurface?field=&value=` | Isosurface (binary); **422** when `value` is out of range or the field is missing. |

### Binary format OFB1

`"OFB1"` (4 bytes) · `header_len` u32 LE · JSON header (4-byte aligned) ·
buffers. Header: `{kind: "surface"|"lines", n_points, n_indices, buffers:
{name: {offset, length, type: "f32"|"u32"}}, fields: {name: {buffer, min, max}}}`.
Buffers: `positions` (f32 × 3), `indices` (u32; triangles or segments),
`f:<field>` (f32 per point). Reference decoders:
`backend/app/results_service.py::decode` (Python) and
`frontend/src/lib/ofb.ts` (TypeScript).

## System control

| Method & path | Description |
|---|---|
| `POST /api/system/restart` | Admin only. Restarts every container of the Compose project (worker, Redis, API/frontend) through the Docker socket. Returns `{status: "restarting", services}`. **403** `admin.required`; **503** `system.control_unavailable` when `WEBUI_CONTROL_ENABLED=false` or the socket is missing; **503** `system.control_failed` if Docker does not answer or no container is found. |
| `POST /api/system/stop` | Admin only. Stops the Compose containers without deleting volumes or data. Returns `{status: "stopping", services}`. Same error codes as `/restart`. |

## Terminal (disabled by default)

| Method & path | Description |
|---|---|
| `GET /api/terminal/commands` | `{enabled, commands}`: list of allowed commands. |
| `POST /api/terminal/exec` | `{case_id, command}`. Requires `ENABLE_TERMINAL=true`, otherwise **403**; command outside the whitelist → **400**. Queues a Celery job like mesh/run and returns `{case_id, command, job_id}`: follow it with `GET /api/jobs/{job_id}`. |
