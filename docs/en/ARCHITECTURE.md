# Architecture

> 🇮🇹 [Versione italiana](../it/ARCHITECTURE.md) · [Manual](README.md) · [Tutorial](TUTORIAL.md) · [API](API.md) · [Deploy](DEPLOY.md) · [Changelog](../../CHANGELOG.md)

## Table of contents

1. [Overview and deployment diagram](#overview-and-deployment-diagram)
2. [Main dependencies](#main-dependencies-real-versions)
3. [Life of a case](#life-of-a-case)
4. [Data on disk](#data-on-disk)
5. [Backend](#backend-fastapi-api)
6. [Celery worker](#celery-worker-and-openfoam-pipeline)
7. [Security](#security)
8. [Main design choices](#main-design-choices)
9. [Folder map](#folder-map)
10. [Tests and CI](#tests-and-ci)
11. [Known limits](#known-limits)

## Overview and deployment diagram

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
  A -- SQLite webui.db --> V
```

In production a TLS reverse proxy publishes only the API; worker, Redis and
the Docker socket stay on the private Compose network.

```mermaid
flowchart TB
  U[User<br/>browser] -- HTTPS --> P[TLS reverse proxy<br/>Caddy · nginx · Traefik]
  P -- HTTP :8000 --> A[api<br/>FastAPI + static frontend]
  subgraph compose[Private Docker network]
    A -- REST / WebSocket --> R[(redis<br/>redis:7-alpine)]
    R -- Celery task --> W[worker<br/>Ubuntu 26.04 + OpenFOAM ESI v2406]
    W -- Pub/Sub events --> R
    A <-- /data --> V[(cases volume<br/>cases · users.json · webui.db)]
    W <-- /data --> V
    A -. Docker socket .-> D[Docker Engine<br/>Restart / Stop WebUI]
    W --- RV[(redis_data volume<br/>sessions · queues · locks)]
    R --- RV
  end
```

| Piece | Where | Notes |
|---|---|---|
| TLS proxy | host | Terminates HTTPS, forwards `X-Forwarded-For` and WebSocket; `TRUSTED_PROXIES` in `.env`. |
| `api` | Compose | Port 8000 internal only; mounts the Docker socket only for service control (`WEBUI_CONTROL_ENABLED`). |
| `worker` | Compose | `--concurrency=2`, embedded beat for TTL cleanup; `mem_limit 16g`, `cpus: 8`. |
| `redis` | Compose | Celery queue, Pub/Sub, per-case lock, sessions, rate limiting, indexes. |
| Volumes | Docker | `cases` (persistent data, backup with `scripts/backup.sh`) and `redis_data` (rebuildable). |

Three persistent services plus Redis:

| Service | Image | Responsibility |
|---|---|---|
| `api` | `python:3.12-slim` (frontend built in `node:26-slim`) | REST + WebSocket, dictionary generation (`foam_templates/`), geometry analysis (`stl_geometry.py`), results post-processing (`results_service.py`), PDF reports, static frontend. |
| `worker` | `ubuntu:26.04` + OpenFOAM ESI v2406 (`openfoam2406-default`) | Runs `blockMesh`, `snappyHexMesh`, `cfMesh`, `checkMesh`, the solver and `foamToVTK`; exports the GLB mesh preview and thumbnails; publishes live events. cfMesh is included in the `openfoam2406-default` package; `worker/Dockerfile` checks `cartesianMesh -help` at build time and the `cfmesh-runtime` CI job runs `cartesianMesh` + `checkMesh` on a demo STL inside the final image. |
| `redis` | `redis:7-alpine` | Celery broker and result backend, Pub/Sub events, per-case lock, queue reservation, cancellation flags, sessions (in-memory fallback if unavailable), rate limiting and indexes (`job:case-index`, `case:metadata-index`). |

The experimental GPU container (`docker-compose.gpu.yml`) uses
`nvidia/cuda:13.5.0-devel-ubuntu22.04` with OpenFOAM 2406 and OGL: it is not
aligned with the main worker image and does not include cfMesh.

API and worker share the `cases` volume (`/data/cases/<case_id>/`). There is
no separate viewer service. The frontend is served by the API as a static
bundle (`/app/static`).

## Main dependencies (real versions)

| Component | Version | Where |
|---|---|---|
| FastAPI | 0.165.1 | `backend/requirements.txt` |
| Uvicorn | 0.55.0 | `backend/requirements.txt` |
| Pydantic | 2.14.4 | `backend/requirements.txt` |
| Celery | `celery[redis]==5.7.0` | `backend/requirements.txt`, `worker/requirements.txt` |
| redis-py | `redis==8.2.0` | `backend/requirements.txt`, `worker/requirements.txt` |
| foamlib | `foamlib==1.10.7` | `backend/requirements.txt` |
| PyVista | `pyvista==0.49.3` | `backend/requirements.txt`, `worker/requirements.txt` |
| VTK | `vtk==9.7.2` | `backend/requirements.txt`, `worker/requirements.txt` |
| trimesh | `trimesh==4.4.9` | STL analysis/repair, GLB export |
| numpy | `>=2.5.5,<2.6` | numerical computation (aligned between backend and worker) |
| OpenFOAM ESI | v2406 (`openfoam2406-default`) | `worker/Dockerfile`, CI integration |

`pyvista==0.49.3` and `vtk==9.7.2` must be upgraded together: PyVista's API
depends on the VTK version. FastAPI `0.165.1`, Celery `5.7.0`, redis `8.2.0`,
foamlib `1.10.7` are pinned in the requirements. Docker images install from
`backend/requirements.lock` and `worker/requirements.lock`; backend and worker
share the same versions of `numpy`, `trimesh`, `celery[redis]`, `redis`,
`pyvista` and `vtk` (parity test in `worker/tests/test_parity.py`).

## Life of a case

1. **Create** — `POST /api/cases/` creates `case.json` and a default
   `config.json`. The owner is the authenticated user (or none in open mode).
   With `template` the backend applies a preset (solver, boundary conditions,
   mesh, run) from `foam_templates/templates.py`.
2. **Upload** — STL into `constant/triSurface/`; writes are atomic and under
   the case lock. **Analysis** — `POST /api/geometry/{id}/analyze` (with
   `repair=true` it rewrites the STL and therefore requires the lock, **409**
   if a job is running).
3. **Save configuration** — `POST /api/cases/{id}/config` validates the whole
   `CaseConfig` (Pydantic), rejects if the case is busy (**409**), generates
   every dictionary for `config.physics.solver` and re-parses each one with
   foamlib.
4. **Mesh / Run** — `POST /api/jobs/mesh|run`: the API re-validates
   `config.json` (**422**), reserves the case in the queue, checks the Redis
   lock (**409**) and enqueues the Celery task. The full sequence is in the
   diagram below.
5. **Worker** — acquires `lock:case:<id>` (`SET NX EX 120`, renewed during
   every step, released by a compare-and-delete Lua script), runs each OpenFOAM
   step in a dedicated process group and publishes `log` / `residuals` / `step`
   events on `case:<id>:events`.
6. **Post** — `foamToVTK`, `checkMesh` parsing, `mesh_report.json` /
   `report.json`, run archive (`postProcessing/runs/<job_id>.json`), thumbnails.
7. **Observe** — the browser WebSocket receives a snapshot (residuals + log
   tails) and then live events; if the WebSocket drops, the UI falls back to
   polling.
8. **Results** — `/api/results/{id}/…` reads the VTK volume through an LRU
   cache (entries `RESULTS_CACHE_MAX_ENTRIES`, budget `RESULTS_CACHE_BUDGET_MB`),
   computes slice/clip/streamline/iso-surface on demand and returns compact
   binary geometry (`OFB1`).

```mermaid
sequenceDiagram
  autonumber
  participant UI as Browser
  participant API as FastAPI API
  participant R as Redis
  participant W as Celery worker
  participant FS as cases volume
  UI->>API: POST /api/jobs/run {case_id}
  API->>R: queue reservation (queued_case_reservation)
  API->>API: re-validate config.json (422) and lock (409)
  API->>R: send_task + record_run in case.json
  API-->>UI: {job_id, case_id}
  UI->>API: WebSocket /api/jobs/case/{id}/ws
  API-->>UI: snapshot (residuals + log tails)
  R->>W: task tasks.run_openfoam_case
  W->>R: lock:case:<id> (SET NX EX 120)
  loop OpenFOAM steps
    W->>FS: run solver/mesh in a process group
    W->>R: log / residuals / step events
    R-->>API: Pub/Sub case:<id>:events
    API-->>UI: live events (ping/pong every 20 s)
  end
  W->>FS: foamToVTK, report.json, run archive, thumbnails
  W->>FS: record_run_outcome (terminal state in case.json)
  W->>R: release lock:case:<id>
  UI->>API: GET /api/results/{id}/...
  API-->>UI: OFB1 geometry + fields
```

## Data on disk

Everything under `DATA_ROOT` (default `/data`, Docker volume `cases`):

| Path | Content |
|---|---|
| `cases/<case_id>/case.json` | Source of truth for case metadata: name, description, owner, shared users (`shared_with`), solver, status and run history (terminal outcome), `updated_at`. |
| `cases/<case_id>/config.json` | Validated configuration (`CaseConfig`: physics, mesh, boundaries, function_objects, run). |
| `cases/<case_id>/ui_state.json` | Wizard state saved by the frontend (`version` field for migrations); exempt from the job lock because OpenFOAM never reads it. |
| `cases/<case_id>/system/`, `constant/`, `0/` | Generated (and file-editor editable) OpenFOAM dictionaries. |
| `cases/<case_id>/constant/triSurface/` | STL geometry; repaired originals are kept in `.original/`. |
| `cases/<case_id>/postProcessing/` | `mesh_report.json`, `report.json`, `residuals.json`, `mesh_preview.glb`, `thumb_*.png` thumbnails, `runs/<job_id>.json` archive. |
| `cases/<case_id>/VTK/`, `processor*/` | VTK output and MPI partitions (excluded from ZIP and file listing). |
| `users.json` | Local accounts (`username`, role, `disabled`, `auth_version`, scrypt hash, timestamps). `.corrupt` backup if the JSON is unreadable. |
| `webui.db` | SQLite index (`cases`, `runs`, `job_index`) created when `DATABASE_ENABLED=true`; `DATABASE_PATH` can override the path. |

TTL cleanup removes case directories older than `CASE_TTL_DAYS` (periodic
cleanup runs in the worker; `POST /api/cases/cleanup` queues the same task for the admin).
Quotas are per case (`MAX_CASE_STORAGE_MB`) and total (`MAX_TOTAL_STORAGE_MB`,
0 = unlimited).

## Backend (FastAPI API)

| Module | Responsibility |
|---|---|
| `main.py` | App factory, CORS, security headers, healthcheck, error handling, static frontend mount. |
| `config.py` | `Settings` from environment variables (`DATA_ROOT`, limits, security, `LOG_FORMAT`, `DATABASE_ENABLED`, …). |
| `models.py` | `CaseConfig` and Pydantic models with strict validation (solver whitelist, geometry, mesh, boundaries, function objects). |
| `constants.py` | Whitelists shared with the worker (`ALLOWED_SOLVERS`, terminal commands). |
| `errors.py` | `ApiError` and stable codes `{detail, message, code, params}`. |
| `security.py` | `require_auth`, roles, case access (`owner`/`shared_with`/admin), `safe_join`, constant-time comparison. |
| `users.py`, `sessions.py` | Local scrypt users, `auth_version`, Redis sessions with in-memory fallback, IP+username login rate limit with backoff, `ofweb_session` cookie. |
| `db.py` | SQLite index (`cases`, `runs`, `job_index`), best-effort dual write, idempotent import, filesystem fallback. |
| `logging_config.py` | Text or JSON formatter (`LOG_FORMAT=json`) with `request_id` from a `ContextVar` and `X-Request-ID` header. |
| `job_progress.py`, `residuals.py` | Per-kind job progress estimation and initial-residual parsing from OpenFOAM logs. |
| `resources.py` | CPU (cores/packages), RAM, NVIDIA/AMD GPU and disk monitoring; hwmon/thermal-zone sensors and RAPL power with `t:` (temperature) and `p:` (power) keys. |
| `foam_templates/` | `dicts.py` (system/constant), `fields.py` (`0/*`), `solver_info.py`, `templates.py` (project presets): dictionary generation and validation. |
| `stl_geometry.py` | STL metrics, watertightness, repair, Reynolds, domain and seed suggestions. |
| `results_service.py` | PyVista VTK reading, LRU cache, slice/clip/streamline/iso-surface, `OFB1` codec. |
| `case_series.py`, `report_pdf.py` | Forces/residuals series from logs, PDF report. |
| `routers/` | `auth`, `users`, `cases`, `files`, `geometry`, `results`, `terminal`, `validation`, `meta`, `system` (Restart/Stop through the Docker Engine API over a unix socket, admins only), plus the `routers/jobs/` package (`state.py`, `locks.py`, `reconcile.py`, `runs.py`, `logs.py`, `export.py`, `ws.py`). |

## Celery worker and OpenFOAM pipeline

| Module | Responsibility |
|---|---|
| `tasks.py` | Celery entry point, configuration, `run_step` (process group, timeout, cancel, log/residual streaming), job tasks (`run`, `mesh`, `cleanup_old_cases`), `record_run_outcome`. |
| `run_pipeline.py` | Full run: input checks, mesh, decompose, solver, reconstruct, post. |
| `mesh_pipeline.py` | Meshing only: `cartesianMesh`/`blockMesh`/`snappyHexMesh`, `checkMesh`, `foamToVTK`, GLB preview. |
| `postprocessing.py` | Log/`checkMesh`/residual parsing, run archive. |
| `terminal.py` | Whitelisted command as a job. |
| `case_lock.py`, `file_locking.py`, `fsutil.py` | Redis `lock:case:<id>`, file locks, atomic writes (`write_text_atomic`). |
| `mesh_export.py`, `mesh_validation.py`, `thumbnails.py` | Light GLB export, mesh quality validation, PNG thumbnails. |
| `constants.py` | Worker copy of shared constants (AST parity test with `backend/app/constants.py`). |

### Job state machine

`POST /api/jobs/mesh|run` → queue reservation (`queued_case_reservation`) →
Celery task → Redis `lock:case:<id>` → OpenFOAM steps → Redis events →
WebSocket. The terminal state is written to `case.json` by
`record_run_outcome`, so run history survives Celery result-backend expiry.

```mermaid
stateDiagram-v2
  [*] --> queued: POST /api/jobs/mesh|run
  queued --> preparing: worker picks up the task
  preparing --> meshing: blockMesh / snappyHexMesh / cartesianMesh
  preparing --> running: case without mesh steps
  meshing --> running: full run
  meshing --> postprocessing: mesh-only job
  running --> postprocessing: solvers + reconstructPar
  postprocessing --> completed
  queued --> cancelled: POST /cancel
  preparing --> cancelled
  meshing --> cancelled
  running --> cancelled
  running --> failed: error or timeout
  meshing --> failed
  postprocessing --> failed
  completed --> [*]
  failed --> [*]
  cancelled --> [*]
```

Live status comes from Redis/Celery and is mapped by the backend (`queued`,
`preparing`, `meshing`, `running`, `postprocessing`, `completed`, `failed`,
`cancelled`); the terminal state is persisted in `case.json`. While queued,
the job detail returns `worker_online` (Celery ping with a 1.0 s timeout) and
the `log_tail` of the current step.

### Celery configuration

API and worker share the same configuration: `task_acks_late=True`,
`worker_prefetch_multiplier=1`, `task_track_started=True`, soft time limit
`JOB_TIMEOUT_SECONDS`, hard time limit +600 s, `result_expires=7 days`, JSON
serialization, and a `beat_schedule` with `cleanup-old-cases` in the worker.
The worker runs with `--concurrency=2` and `-B` (embedded beat): two different
cases in parallel, two jobs on the same case always excluded by the lock.

### OpenFOAM command safety

Every step launches an executable in a dedicated process group, without a
shell, with fixed `argv` and environment variables built by the worker. The
wrapper script clears positional parameters before `source` of `etc/bashrc`
(avoids the `SIGSEGV` from recursive `config.sh/setup`). `revoke(terminate=True)`
is not used: cancel sets `cancel:<job>`, `run_step` polls it every 250 ms and
sends SIGTERM (then SIGKILL after 5 s) to the whole process group.

## Security

| Area | Mechanism |
|---|---|
| Authentication | Local accounts in `DATA_ROOT/users.json` with scrypt hashes, `admin` and `user` roles; `AUTH_USERNAME`/`AUTH_PASSWORD` (or `AUTH_PASSWORD_HASH`) as bootstrap admin. `API_KEY` for scripts and CI (`X-API-Key` or WebSocket first message); never in the JS bundle. |
| Sessions | `ofweb_session` cookie, HttpOnly, `SameSite=Lax`, `Secure` with `SESSION_COOKIE_SECURE=true`; session stored in Redis with `SESSION_TTL_HOURS` TTL. `GET /api/auth/mode` reports `store` = `redis` or `memory` (in-memory fallback). Every user has `auth_version`: password change, role change or disabling revokes all their sessions. Logout deletes the session. |
| Authorization | `security.require_auth` authenticates every request; `check_case_access` / `require_case_owner` filter by owner, `shared_with` and role. Admins see everything; ownerless cases are read-only for standard users. The sharing directory (`GET /api/users/directory`) exposes only username and role of active users. |
| Service control | `POST /api/system/restart|stop` is for administrators only and uses the Docker socket mounted by Compose (`WEBUI_CONTROL_ENABLED`, order worker → Redis → API). The socket is root-equivalent on the host: disable it if you do not need it. |
| CSRF | `CSRF_ENABLED=true`: `Origin`/`Sec-Fetch-Site` consistent with the host or double-submit token (`ofweb_csrf` + `X-CSRF-Token`). |
| Rate limit | Login per IP + username with backoff and `Retry-After`; `TRUSTED_PROXIES` decides whether `X-Forwarded-For` is used. Job starts per case are limited by `JOB_RATE_LIMIT_PER_MINUTE`. |
| Production | `APP_ENV=production` requires `API_KEY`, a user credential and `CORS_ORIGINS` without `*`; disables `/docs` and `/openapi.json`; adds HSTS. Security headers on every response (nosniff, X-Frame-Options, Referrer-Policy, CSP), `Cache-Control: no-store` on `index.html` and `immutable` on `/assets/*`. Startup warning if `SESSION_COOKIE_SECURE` is off. |
| Files | Every path goes through `safe_join` (no `..`, no symlink escaping the case), case ids are validated; atomic uploads with extension, size (`MAX_UPLOAD_MB`) and quota limits (`MAX_CASE_STORAGE_MB`, `MAX_TOTAL_STORAGE_MB`); `POST /upload` and the editor are blocked while a job runs, except `ui_state.json`. |
| Dictionaries and commands | Values are typed or whitelisted on both API and worker; no free text reaches `argv` or dictionaries; the terminal is off by default with a fixed whitelist. |
| Errors | `errors.py` turns every error into `{detail, message, code, params}`: the client translates `code`, the server log keeps the detail. |

## Main design choices

### Typed dictionaries, then verified

No free text reaches an OpenFOAM file: numbers are typed by Pydantic, names
must match a regex or a whitelist. After writing, every dictionary is re-parsed
with foamlib; a syntax error becomes **422** with the file name.
`blockMeshDict` and `snappyHexMeshDict` stay templates because foamlib does not
represent heterogeneous `blocks`/`vertices` lists: the foamlib check replaces
the ideal "no f-string".

### Per-case Redis lock and queue

A file lock only protects processes sharing the same kernel. The Redis lock is
atomic, has a short TTL renewed by the steps and is released only when the
token matches. In addition, `queued_case_reservation` reserves the case while
the job is queued, so two consecutive requests cannot both pass the **409**
check. `case.json` also has a file lock (`fsutil.case_json_lock`) to serialize
concurrent read-modify-write between API and worker.

### Cooperative cancellation

`revoke(terminate=True)` would kill the Celery pool process and leave `mpirun`
orphaned. Cancel sets `cancel:<job>`; `run_step` polls it every 250 ms and sends
SIGTERM (then SIGKILL after 5 s) to the whole **process group**.

### Initial residuals

Charts show the solver's *Initial residual*: that is the convergence criterion.
The *Final residual* depends on the linear solver tolerance and stays flat even
when the solution does not converge.

### Mesh preview without GPU/display

The preview is written as GLB with trimesh from numpy buffers. Thumbnails are
rendered with VTK and need an X display, so the worker starts under `xvfb-run`.

### Server-side results

vtk.js has no reader for `vtkUnstructuredGrid` (`internal.vtu`), so the browser
cannot load the volume. The server computes the geometry and the LRU cache
bounds memory; the client colours it (colormaps are applied in the browser:
changing colormap or range is instant).

### Cleanup and quotas

Periodic TTL cleanup runs in the **worker beat** (`celery worker -B`, task
`tasks.cleanup_old_cases`, interval `CASE_CLEANUP_INTERVAL_SECONDS`, default
3600; 0 disables it): it removes cases not updated for more than `CASE_TTL_DAYS`
days, skipping those with an active `lock:case:<id>`, and deletes nothing when
Redis does not answer. On startup the API only reconciles history and performs
the idempotent DB import; `POST /api/cases/cleanup` queues the same worker task
for manual admin cleanup. Storage quotas answer **507**; cached resources (meshes, users, Redis
clients) have limits or invalidation. `/api/health` also checks that the
`DATA_ROOT` volume is writable (`disk.writable`, with a test write) and reports
`disk.low_space` below `MIN_FREE_MB`; `status` becomes `degraded` if the volume
is not writable.

### Relational database — ADR (Phase B, 19/12/2026)

**Decision:** SQLite at `DATA_ROOT/webui.db` (tables `cases`, `runs`,
`job_index`) for case metadata, indexed run history and job→case index.
PostgreSQL only if multi-instance is ever needed; Redis stays for Celery queue,
locks, sessions, rate limiting and Pub/Sub. `case.json` files remain the source
of truth: writes are dual (file + best-effort DB) and every read falls back to
the filesystem if the DB is missing or fails.

**Costs:** one more file in the volume (included in `scripts/backup.sh` via a
consistent sqlite3 backup), schema created with `CREATE TABLE IF NOT EXISTS` at
startup, idempotent import from `case.json`; no ORM and no new service.
`DATABASE_ENABLED=false` disables the DB and restores the previous behaviour.

**Rollback:** set `DATABASE_ENABLED=false` (or delete `DATA_ROOT/webui.db`) and
restart; `case.json` already holds all data. Case listing uses the DB when
available (`db.list_cases` re-reads only `case.json` files whose stat changed)
and falls back to the Redis index/cache otherwise.

### Observability and structured logs

`LOG_FORMAT=json` (default `text`) emits one JSON line per log with `ts`,
`level`, `logger`, `message`, `request_id` and extra fields (`case_id`,
`job_id`, `step` in the worker). The HTTP middleware generates `request_id` (or
reuses `X-Request-ID`), echoes it in the response header and binds it to the
request logs; the access log records method, path, status and duration. No
secret is logged: headers and bodies are not included.

### WebSocket heartbeat

`case_ws` sends `{"type":"ping"}` every 20 s and closes with **4408** if no
activity (pong or other messages) arrives within 60 s; the client answers
`{"type":"pong"}` and reconnects with exponential backoff. The decision logic
lives in the `Heartbeat` class (testable with a fake clock).

### State persistence

Wizard state lives in a Zustand store hydrated from `ui_state.json` and saved
with debounce; `config.json` remains the representation for OpenFOAM. Loading
404s and real errors are distinct; the schema has a `version` field for
migrations. Relational metadata lives in `/data/webui.db`: the API creates it at
startup with `CREATE TABLE IF NOT EXISTS` and fills it with an idempotent
import from `case.json`; the DB is an index, not the source of truth.

## Folder map

```
backend/app/
  main.py                 app factory, CORS, security headers, health, error handler
  config.py               environment settings
  models.py               CaseConfig and related models (validation)
  constants.py            shared whitelists (solvers, commands)
  errors.py               stable error codes {detail, message, code, params}
  security.py             authentication, roles, case access, safe_join
  users.py, sessions.py   local users (scrypt, auth_version), Redis sessions, rate limit
  db.py                   SQLite index (cases, runs, job_index) with file fallback
  resources.py            CPU (cores/packages), RAM, GPU, disk monitoring (t:/p: sensors)
  job_progress.py, residuals.py   job progress, initial-residual parsing
  logging_config.py       optional JSON formatter and request_id (ContextVar)
  foam_templates/         dicts.py (system/constant), fields.py (0/*), solver_info.py, templates.py
  stl_geometry.py         STL metrics/repair, flow, domain suggestions
  results_service.py      VTK → slice/clip/streamline/iso, OFB1 codec, LRU cache
  case_series.py, report_pdf.py   forces/residuals series, PDF report
  routers/                auth, users, cases, files, geometry, results, terminal, validation, meta, system
  routers/jobs/           state.py (Redis/history), locks.py, reconcile.py, runs.py,
                          logs.py, export.py, ws.py (WebSocket + heartbeat)
worker/
  tasks.py                Celery entry point, run_step, job orchestration
  run_pipeline.py         full run (mesh, solver, post)
  mesh_pipeline.py        meshing-only pipeline
  postprocessing.py       log/checkMesh/residual parsing, run archive
  terminal.py             whitelisted command as a job
  case_lock.py            Redis lock
  mesh_export.py          mesh inspection and GLB export
  mesh_validation.py      mesh quality validation
  file_locking.py, fsutil.py   file locks and filesystem utilities
  thumbnails.py           results thumbnails
frontend/src/
  components/layout/      AppShell, ProjectLayout (3 panels), Topbar, ShareDialog, CommandPalette
  components/viewport/    ProjectViewport, ResultsScene, OfbLayers, STL/GLTF loaders
  components/panels/      LogViewer, SystemStatusCard, ResourceMonitorCard, ...
  features/               geometry, mesh, physics, boundaryConditions, simulation, results, files, projects, settings
  stores/ hooks/ lib/     wizardStore, resultsStore, viewportStore; persistence, WebSocket; ofb/colormap/config mapping, solvers, apiErrors
  i18n/                   translation helper; EN dictionaries in en/{common,dashboard,project,mesh,simulation,results,settings}.ts
  features/mesh/          MeshSettingsForm composed of MeshTypeSection, RefinementSection, MeshDomainSection
scripts/
  setup.sh, backup.sh, cleanup.sh, real_machine_check.py, demo_data.py, gpu_benchmark.py, check_auth_ws.py
docs/
  it/, en/, images/, archive/
```

## Tests and CI

Local suites: `backend/tests` (pytest, ~420 tests, including `test_docs.py`,
`test_error_codes.py` and the integration tests in `backend/tests/integration`),
`worker/tests` (pytest under `xvfb-run`), `frontend/src/__tests__` (Vitest +
Testing Library) and `frontend/e2e` (Playwright: smoke and a11y with axe).

`.github/workflows/ci.yml` runs: `lint` (`ruff check`, `ruff format --check`,
`mypy` on core modules), `backend` (pytest), `worker`
(pytest under `xvfb-run`), `frontend` (Node 22 and 24: typecheck, eslint, vitest,
coverage, build), `openfoam-integration` (OpenFOAM ESI 2406 on an Ubuntu runner;
tests must pass with no skips and failure logs are published as an annotation),
`e2e` (Playwright + axe with a real Redis service, plus a login/session/WebSocket
check via `scripts/check_auth_ws.py`), `docker` (compose build),
`cfmesh-runtime` (`cartesianMesh` + `checkMesh` in the worker image) and the
weekly dependency audit.

## Known limits

See the manual's [known limits](README.md#known-limits), [`ROADMAP.md`](../../ROADMAP.md)
(cycle status and open work) and the real-machine verification items of Phase G
of the 15th cycle ([archive](../archive/ROADMAP-cycles-15.md)). Findings F1–F7
from the 17th cycle are closed in Phases A–E; only real-machine verification
with Docker/OpenFOAM/GPU (D4) is still open.
