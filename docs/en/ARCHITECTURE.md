# Architecture

> 🇮🇹 [Versione italiana](../it/ARCHITECTURE.md) · [Manual](README.md) · [API](API.md)

## Overview

```mermaid
flowchart LR
  B[Browser<br/>React + three.js] -- REST /api --> A[API<br/>FastAPI]
  B -- WebSocket /api/jobs/case/:id/ws --> A
  A -- send_task --> R[(Redis)]
  R -- task --> W[Worker<br/>Celery + OpenFOAM ESI]
  W -- Pub/Sub case:id:events --> R
  R -- events --> A
  W <-- files --> V[(cases volume)]
  A <-- files --> V
  A -- PyVista --> V
```

Three persistent services plus Redis:

| Service | Image | Responsibility |
|---|---|---|
| `api` | `python:3.12-slim` (frontend built in `node:26-slim`) | REST + WebSocket, dictionary generation (`foam_templates/`), geometry analysis (`stl_geometry.py`), results post-processing (`results_service.py`), PDF report, static frontend. |
| `worker` | `ubuntu:26.04` + OpenFOAM ESI v2406 (`openfoam2406-default`) | Runs `blockMesh`, `snappyHexMesh`, `cfMesh`, `checkMesh`, the solver and `foamToVTK`; exports the mesh preview (GLB) and thumbnails; publishes live events. cfMesh is included in the `openfoam2406-default` package, `worker/Dockerfile` checks `cartesianMesh -help` at build time and the `cfmesh-runtime` CI job runs `cartesianMesh` + `checkMesh` on a demo STL inside the final image. |
| `redis` | `redis:7-alpine` | Celery broker and result backend, Pub/Sub events, per-case lock, queue reservation, cancel flags, sessions, rate limits and indexes (`job:case-index`, `case:metadata-index`). |

The experimental GPU container (`docker-compose.gpu.yml`) uses
`nvidia/cuda:13.5.0-devel-ubuntu22.04` with OpenFOAM 2406 and OGL: it is not
aligned with the main worker image and does not include cfMesh.

API and worker share the `cases` volume (`/data/cases/<case_id>/`). There is no
separate viewer service.

## Main dependencies (actual versions)

| Component | Version | Where |
|---|---|---|
| FastAPI | 0.165.1 | `backend/requirements.txt` |
| Uvicorn | 0.55.0 | `backend/requirements.txt` |
| Pydantic | 2.14.4 | `backend/requirements.txt` |
| Celery | 5.7.0 | `backend/requirements.txt`, `worker/requirements.txt` |
| redis-py | 8.2.0 | `backend/requirements.txt`, `worker/requirements.txt` |
| foamlib | 1.10.7 | `backend/requirements.txt` |
| PyVista | 0.49.3 | `backend/requirements.txt`, `worker/requirements.txt` |
| VTK | 9.7.2 | `backend/requirements.txt`, `worker/requirements.txt` |
| trimesh | 4.4.9 (backend), 5.2.2 (worker) | STL analysis/repair, GLB export |
| numpy | `>=2,<2.3` (backend), `>=2.5.5,<2.6` (worker) | numerical work |
| OpenFOAM ESI | v2406 (`openfoam2406-default`) | `worker/Dockerfile`, CI integration |

Versions pinned in the requirements: `foamlib==1.10.7`, `pyvista==0.49.3`,
`vtk==9.7.2`, FastAPI `0.165.1`, Celery `5.7.0`, redis `8.2.0`.
`pyvista==0.49.3` and `vtk==9.7.2` must be upgraded together: PyVista's API
depends on the VTK version.

## Life of a case

1. **Create** — `POST /api/cases/` creates `case.json` and a default
   `config.json`. The owner is the authenticated user (or none in open mode).
2. **Upload** — STL into `constant/triSurface/`; writes are atomic and hold the
   case lock. **Analysis** — `POST /api/geometry/{id}/analyze` (with
   `repair=true` the STL is rewritten and the lock is needed: **409** if a job
   is running).
3. **Save configuration** — `POST /api/cases/{id}/config` validates the whole
   `CaseConfig` (Pydantic), rejects busy cases (**409**), generates every
   dictionary for `config.physics.solver` and re-parses each one with foamlib.
4. **Mesh / Run** — `POST /api/jobs/mesh|run`: the API re-validates
   `config.json` (**422**), reserves the case in the queue, checks the Redis
   lock (**409**) and queues the Celery task.
5. **Worker** — takes `lock:case:<id>` (`SET NX EX 120`, renewed during steps,
   released by a compare-and-delete Lua script), runs each OpenFOAM step in a
   dedicated process group and publishes `log` / `residuals` / `step` events on
   `case:<id>:events`.
6. **Post** — `foamToVTK`, `checkMesh` parsing, `mesh_report.json` /
   `report.json`, run archive (`postProcessing/runs/<job_id>.json`), thumbnails.
7. **Observe** — the browser WebSocket receives a snapshot (residuals + log
   tails) then live events; if the WebSocket drops, the UI falls back to polling.
8. **Results** — `/api/results/{id}/…` reads the VTK volume from an LRU cache
   (`RESULTS_CACHE_MAX_ENTRIES` entries, `RESULTS_CACHE_BUDGET_MB` budget),
   computes slice/clip/streamlines/isosurface on request and returns compact
   binary geometry (`OFB1`).

## Security

| Area | Mechanism |
|---|---|
| Authentication | Local accounts in `DATA_ROOT/users.json` with scrypt hashes and `admin`/`user` roles; `AUTH_USERNAME`/`AUTH_PASSWORD` (or `AUTH_PASSWORD_HASH`) as bootstrap admin. `API_KEY` for scripts and CI (`X-API-Key` or first WebSocket message); never in the JS bundle. |
| Sessions | `ofw_session` cookie, HttpOnly, `SameSite=Lax`, `Secure` with `SESSION_COOKIE_SECURE=true`; session in Redis with `SESSION_TTL_HOURS` TTL. Each user has `auth_version`: password change, role change or disabling revokes all their sessions. Logout deletes the session. |
| Authorization | `security.require_auth` authenticates every request; `check_case_access` / `require_case_owner` filter by owner, `shared_with` and role. Admins see everything; ownerless cases are read-only for standard users. |
| CSRF | `CSRF_ENABLED=true`: matching `Origin`/`Sec-Fetch-Site`, or double-submit token (`ofweb_csrf` + `X-CSRF-Token`). |
| Rate limiting | Login by IP + username with backoff and `Retry-After`; `TRUSTED_PROXIES` decides whether `X-Forwarded-For` is used. Job launches per case are limited by `JOB_RATE_LIMIT_PER_MINUTE`. |
| Production | `APP_ENV=production` requires `API_KEY`, a user credential and `CORS_ORIGINS` without `*`; disables `/docs` and `/openapi.json`; adds HSTS. Security headers on every response (nosniff, X-Frame-Options, Referrer-Policy, CSP), `Cache-Control: no-store` on `index.html` and `immutable` on `/assets/*`. Startup warning if `SESSION_COOKIE_SECURE` is off. |
| Files | Every path goes through `safe_join` (no `..`, no symlink escape), case ids validated; atomic uploads with extension, size (`MAX_UPLOAD_MB`) and quota limits (`MAX_CASE_STORAGE_MB`, `MAX_TOTAL_STORAGE_MB`); upload and editor are blocked while a job runs, except `ui_state.json`. |
| Dictionaries and commands | Values are typed or whitelisted on both API and worker; no free text reaches `argv` or dictionaries; terminal is off by default with a fixed whitelist. |
| Errors | `errors.py` turns every error into `{detail, message, code, params}`: the client translates `code`, the server log keeps the detail. |

## Key design choices

### Typed dictionaries, then verified
No free text reaches an OpenFOAM file: numbers are typed by Pydantic, names must
match a regex or whitelist. After writing, every dictionary is re-parsed with
foamlib; a syntax error becomes **422** with the file name. `blockMeshDict` and
`snappyHexMeshDict` stay templates because foamlib cannot represent the
heterogeneous `blocks`/`vertices` lists: the foamlib check replaces the ideal
“no f-string”.

### Redis case lock and queue
A file lock only protects processes that share the kernel. The Redis lock is
atomic, has a short TTL renewed by running steps and is released only if the
token matches. `queued_case_reservation` also reserves the case while the job is
queued, so two consecutive requests cannot both pass the **409** check.
`case.json` additionally has a file lock (`fsutil.case_json_lock`) to serialise
concurrent API/worker read-modify-write cycles.

### Cooperative cancel
`revoke(terminate=True)` would kill the Celery pool process and leave `mpirun`
orphaned. Cancel sets `cancel:<job>`; `run_step` polls it every 250 ms and sends
SIGTERM (then SIGKILL after 5 s) to the whole **process group**.

### Celery configuration
Backend and worker share the same configuration: `task_acks_late=True`,
`worker_prefetch_multiplier=1`, `task_track_started=True`, soft time limit
`JOB_TIMEOUT_SECONDS`, hard time limit +600 s, `result_expires=7 days`, JSON
serialisation, and a `beat_schedule` with `cleanup-old-cases` on the worker.
The worker runs with `--concurrency=2` and `-B` (embedded beat): two different
cases in parallel, two jobs on the same case always excluded by the lock.

### Initial residuals
Charts show the solver's *Initial residual*: that is the convergence criterion.
The *Final residual* depends on the linear solver tolerance and stays flat even
when the solution does not converge.

### Mesh preview without GPU/display
The preview is written as GLB with trimesh from numpy buffers. Thumbnails render
with VTK and need an X display, so the worker starts under `xvfb-run`.

### Server-side results
vtk.js has no reader for `vtkUnstructuredGrid` (`internal.vtu`), so the browser
cannot load the volume. The server computes geometry and the LRU cache bounds
memory; the client colours (colormaps run in the browser: changing colormap or
range is instant).

### Cleanup and quotas
Periodic TTL cleanup runs in the **worker beat** (`celery worker -B`, task
`tasks.cleanup_old_cases`, interval `CASE_CLEANUP_INTERVAL_SECONDS`, default
3600; 0 disables it): it removes cases untouched for more than `CASE_TTL_DAYS`,
skips cases with an active `lock:case:<id>` and deletes nothing if Redis does
not answer. On startup the API only reconciles run history and runs the
idempotent DB import; `POST /api/cases/cleanup` remains for manual admin runs.
Storage quotas answer **507**; caches (mesh, users, Redis clients) have limits
or invalidation. `/api/health` also checks that the `DATA_ROOT` volume is
writable (`disk.writable`, with a test write) and reports `disk.low_space`
below `MIN_FREE_MB`; `status` becomes `degraded` when the volume is not
writable.

### Relational database — ADR (Phase B, 19/12/2026)
**Decision:** SQLite in `DATA_ROOT/webui.db` (tables `cases`, `runs`,
`job_index`) for case metadata, indexed run history and the job→case index.
PostgreSQL only if multi-instance support is needed; Redis stays for the
Celery queue, locks, sessions, rate limits and Pub/Sub. `case.json` files stay
the source of truth: writes are dual (file + best-effort DB) and every read
falls back to the filesystem when the DB is missing or fails.

**Costs:** one more file in the volume (included in `scripts/backup.sh`),
schema created with `CREATE TABLE IF NOT EXISTS` at startup, idempotent import
from `case.json`; no ORM and no new service. `DATABASE_ENABLED=false` disables
the DB and returns to the previous behaviour.

**Rollback:** set `DATABASE_ENABLED=false` (or delete `DATA_ROOT/webui.db`) and
restart; `case.json` already holds all data. The case list uses the DB when
available (`db.list_cases` re-reads only `case.json` files whose stat changed)
and otherwise the Redis index/cache.

### Observability and structured logs
`LOG_FORMAT=json` (default `text`) emits one JSON line per log with `ts`,
`level`, `logger`, `message`, `request_id` and extra fields (`case_id`,
`job_id`, `step` in the worker). The HTTP middleware generates `request_id`
(or reuses `X-Request-ID`), returns it in the response header and binds it to
the request logs; the access log records method, path, status and duration. No
secrets are logged: headers and bodies are never included.

### WebSocket heartbeat
`case_ws` sends `{"type":"ping"}` every 20 s and closes with **4408** when no
activity (pong or other messages) arrives within 60 s; the client answers
`{"type":"pong"}` and reconnects with exponential backoff. The decision lives
in the `Heartbeat` class (testable with a fake clock).

### State persistence
The wizard state lives in a Zustand store hydrated from `ui_state.json` and
saved with a debounce; `config.json` remains the OpenFOAM representation. Load
errors and 404 are distinct, and the schema has a `version` field for migrations.
Relational metadata lives in `/data/webui.db`: the API creates it at startup
with `CREATE TABLE IF NOT EXISTS` and fills it with an idempotent import from
`case.json`; the DB is an index, not the source of truth.

### State persistence
The wizard state lives in a Zustand store hydrated from `ui_state.json` and
saved with a debounce; `config.json` remains the OpenFOAM representation. Load
errors and 404 are distinct, and the schema has a `version` field for migrations.

## Folder map

```
backend/app/
  main.py                 app factory, CORS, security headers, health, error handler
  config.py               settings from environment
  models.py               CaseConfig and related types (validation)
  constants.py            shared whitelists (solvers, commands)
  errors.py               stable error codes {detail, message, code, params}
  security.py             authentication, roles, case access, safe_join
  users.py, sessions.py   local users (scrypt, auth_version), Redis sessions, rate limit
  db.py                   SQLite index (cases, runs, job_index) with file fallback
  resources.py            CPU (cores/packages), RAM, GPU, disk monitor
  logging_config.py       optional JSON formatter and request_id (ContextVar)
  foam_templates/         dicts.py (system/constant), fields.py (0/*), solver_info.py
  stl_geometry.py         STL metrics/repair, flow, domain suggestions
  results_service.py      VTK → slice/clip/streamline/iso, OFB1 codec, LRU cache
  case_series.py, report_pdf.py   force/residual series, PDF report
  routers/                auth, users, cases, files, geometry, results, terminal, validation, meta
  routers/jobs/           state.py (Redis/history), locks.py, reconcile.py, runs.py,
                          logs.py, export.py, ws.py (WebSocket + heartbeat)
worker/
  tasks.py                Celery entry point, run_step, job orchestration
  run_pipeline.py         full run (mesh, solver, post)
  mesh_pipeline.py        mesh-only pipeline
  postprocessing.py       log/checkMesh/residual parsing, run archive
  terminal.py             whitelisted command as a job
  case_lock.py            Redis lock
  mesh_export.py          mesh inspection and GLB export
  mesh_validation.py      mesh quality validation
  file_locking.py, fsutil.py   file locks and filesystem helpers
  thumbnails.py           result thumbnails
frontend/src/
  components/layout/      AppShell, ProjectLayout (3 panels)
  components/viewport/    ProjectViewport, ResultsScene, OfbLayers, STL/GLTF loaders
  features/               geometry, mesh, physics, boundaryConditions, simulation, results, files, projects, settings
  stores/ hooks/ lib/     wizardStore, resultsStore, viewportStore; persistence, WebSocket; ofb/colormaps/config mapping
  i18n/                   translation helper; EN dictionaries in en/{common,dashboard,project,mesh,simulation,results,settings}.ts
  features/mesh/          MeshSettingsForm composed of MeshTypeSection, RefinementSection, MeshDomainSection
scripts/
  setup.sh, backup.sh, cleanup.sh, real_machine_check.py, demo_data.py, gpu_benchmark.py
docs/
  it/, en/, images/, archive/
```

## CI

`.github/workflows/ci.yml` runs: `lint` (ruff), `backend` (pytest, minimum
coverage 80%), `worker` (pytest under `xvfb-run` with coverage over every Python
module of the worker, threshold 85%), `frontend` (Node 22 and 24: typecheck,
eslint, vitest, coverage on Node 22, build), `openfoam-integration` (OpenFOAM ESI
2406 on an Ubuntu runner; tests must pass without skips and a failing log is
published as an annotation), `e2e` (Playwright + axe with a real Redis
service, plus a login/session/WebSocket check via `scripts/check_auth_ws.py`),
`docker` (compose build) and the weekly dependency audit.

## Known limits

See [known limitations](README.md#known-limitations) in the manual and
[`ROADMAP.md`](../../ROADMAP.md).
