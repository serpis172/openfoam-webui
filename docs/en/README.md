# OpenFOAM Web UI — User manual

<img src="../images/logo.svg" alt="OpenFOAM Web UI logo" width="140" height="78" />

> 🇮🇹 [Versione italiana](../it/README.md) · [Tutorial](TUTORIAL.md) · [Architecture](ARCHITECTURE.md) · [API](API.md) · [Deploy](DEPLOY.md)

OpenFOAM Web UI is a self-hosted web application for setting up, running and
inspecting [OpenFOAM](https://www.openfoam.com/) simulations from a browser.
It covers external aerodynamics and heat transfer: steady and transient,
incompressible and compressible, isothermal and buoyant cases, up to LES/DES.
The backend also supports two-phase flow with `interFoam`, but the interface
for multiphase parameters is not exposed yet (see [Known limits](#known-limits)).

![Workspace](images/03-geometria-analisi.png)

## Table of contents

1. [Features](#features)
2. [Requirements](#requirements)
3. [Installation](#installation)
4. [Configuration](#configuration)
5. [The workspace](#the-workspace)
6. [Step-by-step reference](#step-by-step-reference)
7. [Results viewer](#results-viewer)
8. [GPU acceleration (experimental)](#gpu-acceleration-experimental)
9. [Real-machine verification](#real-machine-verification)
10. [Troubleshooting](#troubleshooting)
11. [Tests and CI](#tests-and-ci)
12. [Security](#security)
13. [Project layout](#project-layout)
14. [Known limits](#known-limits)

## Features

| Area | What it provides |
|---|---|
| Workspace | Three panels: step tree with status icons, persistent 3D viewport, resizable properties panel. Per-project state is saved on the server (`ui_state.json`) with debounce and restored on reload; loading 404s and real errors are distinct (Retry/backoff). |
| Geometry | Drag-and-drop upload, 3D preview, statistics, **analysis** (watertightness, frontal area, unit check), **repair**, Reynolds number, suggested turbulence model, first-cell height for y⁺ = 1 and 30, suggested domain/cells and a safe **`locationInMesh`**. Named patch selections and refinement regions created by picking faces in the viewport. |
| Mesh | `blockMesh`, `snappyHexMesh` (surface/volume, distance, box and boundary-layer refinement) and `cfMesh` (`cartesianMesh`, internal or external domain). **2D** and **wedge** options only with `blockMesh`. `checkMesh` parsing; degenerate meshes are reported as invalid with the reason. cfMesh ships with the OpenFOAM ESI v2406 package (`openfoam2406-default`); `worker/Dockerfile` checks `cartesianMesh -help` at build time and the `cfmesh-runtime` CI job runs `cartesianMesh` + `checkMesh` on a demo STL inside the final worker image; cfMesh is verified at runtime, not only at build. |
| Physics | Steady/transient, incompressible/compressible, isothermal/heat transfer, laminar, k-ω SST, k-ε, Spalart–Allmaras, LES (`WALE`, `Smagorinsky`) and DES (`kOmegaSSTDES`, `SpalartAllmarasDES`), material library, gravity. The solver follows from the choices. |
| Boundary conditions | Per-patch editor validated against the patches that really exist (HTTP 422 with the list of available patches). Offered types: `velocityInlet`, `pressureInlet`, `pressureOutlet`, `flowRateInlet`, `wall`, `movingWall`, `noSlipWall`, `slipWall`, `symmetry`, `empty` (2D), `wedge`, `cyclic`. `cyclic` cannot be saved yet (it needs a `neighbourPatch`). |
| Solver | Nine whitelisted solvers (`simpleFoam`, `pimpleFoam`, `interFoam`, `pisoFoam`, `icoFoam`, `rhoSimpleFoam`, `rhoPimpleFoam`, `buoyantSimpleFoam`, `buoyantPimpleFoam`), serial or MPI (`decomposePar`/`reconstructPar`), cooperative process-group cancel, timeout, per-case lock. |
| Monitoring | Live logs and *initial* residuals over WebSocket (20 s heartbeat, backoff reconnect, polling fallback), run history with persisted status. The dashboard also shows machine **resources**: CPU per core and physical package, RAM, GPU (utilisation, VRAM, temperature, power) and `DATA_ROOT` disk (`GET /api/meta/resources`). |
| Results | Slice plane, clip, streamlines and iso-surfaces computed server-side, colormaps, time slider, PNG screenshot, CSV export, automatic dashboard thumbnails. **Forces** panel with Cd/Cl/Cm, centre of pressure and balance; **run comparison**; **PDF report**. |
| Files | File browser with filter and paging, text editor for any dictionary, case ZIP download (excluding `VTK/`, `processor*/` and thumbnails), CSV export of forces and residuals. |
| Projects | Dashboard with recent and favourite projects, running jobs, quick actions, system status and resource monitor; debounced search; grid/list view; project templates that preset solver, boundary conditions, mesh and initial run parameters; clone, rename and delete. |
| Access and language | Local accounts with `admin`/`user` roles, case sharing, login with HttpOnly session cookie (Redis sessions, in-memory fallback), scrypt hashing, login throttling with backoff, logout, session revocation. UI and documentation in **Italian and English**; structured errors `{detail, message, code, params}` translated by the frontend for known codes. |

## Requirements

| Item | Version |
|---|---|
| Docker + Compose plugin | 24+ / v2 |
| Node.js (frontend development and tests only) | 22.12+ or 24 LTS |
| RAM | 8 GB minimum, 16 GB+ recommended above ~5 M cells |
| Disk | 10 GB for images + space for cases |
| Browser | Recent Chrome, Edge or Firefox with WebGL 2 |

The worker image is based on **Ubuntu 26.04** with **OpenFOAM ESI v2406**
(`openfoam2406-default`). OpenFOAM Foundation releases (e.g. 11) are **not**
supported: dictionary keywords and utilities differ.

## Installation

### Linux / macOS

```bash
git clone https://github.com/serpis172/openfoam-webui.git
cd openfoam-webui
cp .env.example .env
# edit .env:
#   REDIS_PASSWORD  alphanumeric only, e.g. `openssl rand -hex 16`
#   API_KEY         e.g. `openssl rand -hex 32`
#   AUTH_PASSWORD   admin password, enables login (recommended)
bash scripts/setup.sh
```

`scripts/setup.sh` checks Docker/Compose, builds the images (the frontend is
built **inside** the API image, so Node is not needed on the host) and starts
the stack. Open <http://localhost:8000>; if you set `AUTH_PASSWORD`, sign in as
`AUTH_USERNAME` (default `admin`). Create other users in **Settings → Users**
(administrators only).

Start and stop the whole stack with one command:

```bash
./scripts/webui.sh start     # start WebUI and all components
./scripts/webui.sh stop      # stop everything (data stays in Docker volumes)
./scripts/webui.sh restart   # restart everything
./scripts/webui.sh status    # show container status
./scripts/webui.sh logs      # follow logs
```

`make start`, `make stop` and `make restart` are shortcuts. Administrators can
also use **Restart WebUI** / **Stop WebUI** in **Settings → WebUI service
control**; the API talks to the Docker socket mounted by Compose
(`WEBUI_CONTROL_ENABLED=true` by default, set `false` to disable).

### Windows (WSL2)

1. Install **Docker Desktop** and enable *Use the WSL 2 based engine* and the
   integration with your Ubuntu distribution.
2. Clone the repository **inside the Linux filesystem** (`~/openfoam-webui`),
   not in `/mnt/c`: bind mounts on `/mnt/c` are slow and break file watching.
3. Run the Linux commands.

### Upgrade

```bash
git pull
docker compose up -d --build
```

Data lives in the Docker volume `cases` and survives rebuilds. If a release
removes Python files, rebuild with `--no-cache` to avoid stale modules.

## Configuration

All settings are environment variables read from `.env`; `.env.example`
documents every entry. `REDIS_URL` and `CASE_ROOT` are not needed with Docker
Compose: they are derived in `docker-compose.yml` from `REDIS_PASSWORD` and
`DATA_ROOT`. `CASE_ROOT` is used by the worker only and is not an API setting.

| Variable | Default | Meaning |
|---|---|---|
| `REDIS_PASSWORD` | — (required) | Redis password, alphanumeric only (it goes into a URL). |
| `API_KEY` | empty | Key for scripts and CI (`X-API-Key`, WebSocket first message). When set, the UI requires an account. It is never embedded in the JS bundle. It grants admin access. |
| `AUTH_MODE` | `auto` | `auto` enables login as soon as a password or a user exists, `password` forces it, `off` disables it. |
| `AUTH_USERNAME` / `AUTH_PASSWORD` / `AUTH_PASSWORD_HASH` | `admin` / empty | Bootstrap administrator; `_HASH` accepts a precomputed scrypt hash. |
| `SESSION_TTL_HOURS` / `SESSION_COOKIE_SECURE` | `12` / `false` | Session lifetime; `true` only behind HTTPS. |
| `TRUSTED_PROXIES` | empty | Trusted reverse-proxy IPs/CIDRs for `X-Forwarded-For` in login rate limiting. |
| `CSRF_ENABLED` | `true` | CSRF check on POST/PUT/PATCH/DELETE. |
| `CORS_ORIGINS` | empty | Allowed browser origins, comma-separated; `*` in development only. |
| `APP_ENV` | `development` | `production` requires `API_KEY`, a credential and CORS without `*`, disables `/docs`, adds HSTS. |
| `DATA_ROOT` | `/data` | Cases, `users.json`, reports and `webui.db` (in compose `/data`, volume `cases`). |
| `DATABASE_ENABLED` / `DATABASE_PATH` | `true` / empty | SQLite index of cases/runs (`DATA_ROOT/webui.db` by default); `false` falls back to `case.json` only. |
| `LOG_FORMAT` | `text` | `json` emits JSON logs with `request_id` (`X-Request-ID` header). |
| `MIN_FREE_MB` | `1024` | Below this free space `/api/health` reports `disk.low_space`. |
| `MAX_UPLOAD_MB` / `MAX_CASES` | `2048` / `100` | Single-file limit and maximum number of cases. |
| `MAX_CASE_STORAGE_MB` / `MAX_TOTAL_STORAGE_MB` | `4096` / `0` | Storage quotas (0 = unlimited); upload over quota returns **507**. |
| `RESULTS_CACHE_MAX_ENTRIES` / `RESULTS_CACHE_BUDGET_MB` | `4` / `1024` | API LRU cache for VTK meshes. |
| `CASE_TTL_DAYS` / `CASE_CLEANUP_INTERVAL_SECONDS` | `30` / `3600` | Automatic old-case cleanup in the worker beat and interval between runs (0 disables it). |
| `JOB_TIMEOUT_SECONDS` / `JOB_RATE_LIMIT_PER_MINUTE` | `86400` / `10` | Job timeout and maximum job starts per case per minute (**429**). |
| `DEFAULT_PROCESSORS` | `4` | Default MPI processor count. |
| `ENABLE_TERMINAL` | `false` | Fixed-whitelist terminal (API only: no UI). |
| `ALLOWED_GEOMETRY_EXTENSIONS` | `.stl,.obj,.vtk,.vtp` | Geometry extensions allowed for upload/repair; full analysis and preview are STL-only. |
| `WEBUI_CONTROL_ENABLED` | `true` | Mounts the Docker socket in the API so admins can restart/stop all Compose services from Settings; `false` disables the buttons. |

## The workspace

* **Header** — IT/EN language selector, save status (*Saved* / *Saving…*),
  theme, command palette (`Ctrl+K`), users entry (admin) and logout.
* **Left — step tree.** Geometry → Mesh → Physics → Boundary conditions →
  Simulation → Results → Files. Icons: done, warning (invalid mesh, failed
  run), spinner for running jobs, todo.
* **Centre — viewport.** Always visible: STL with domain and seed, generated
  mesh or results. Toolbar: wireframe, domain/seed overlay, reset view, PNG
  screenshot.
* **Right — properties.** Form for the current step, resizable.

## Step-by-step reference

### 1. Geometry

Upload a geometry file (drag & drop). The extensions accepted by the backend
come from `ALLOWED_GEOMETRY_EXTENSIONS` (default `.stl,.obj,.vtk,.vtp`).
Preview, rename and full analysis work on **STL files only**: upload a closed
STL in metres, centred near the origin, with flow along +X.

**Analysis and suggestions:**

1. Enter the freestream velocity (flow along **+X**).
2. **Analyse** → metrics, Reynolds, regime, suggested model, first-cell
   height, blockage and warnings (open surface, inverted normals, millimetre
   units).
3. **Repair** closes small holes, realigns normals and removes degenerate
   faces; the original is kept in `constant/triSurface/.original/`.
4. **Apply suggestions** fills domain, cells, surface refinement, first-layer
   thickness, turbulence model and seed point. Suggested domain bounds are
   integers (min rounded down, max rounded up) so the box always contains the
   geometry; every numeric field accepts at most 3 decimals (comma or dot, e.g.
   `2,435`). Rotation/translation fields and the scale factor reset after a
   successful transform.
5. **Named selections and refinements**: picking faces in the viewport creates
   named patch selections and refinement regions for the mesher; they are kept
   in the project state.

### 2. Mesh

* **blockMesh** — uniform structured box, no STL required.
* **snappyHexMesh** — castellated + snap (+ layers) around the STL. The seed
  point (`locationInMesh`) must be inside the fluid and outside the solid.
* **cfMesh** — `cartesianMesh` from the STL, internal or external domain,
  maximum and minimum cell size. The binary ships with the OpenFOAM ESI v2406
  package (`openfoam2406-default`); `worker/Dockerfile` checks `cartesianMesh
  -help` at build time and the `cfmesh-runtime` CI job runs `cartesianMesh` +
  `checkMesh` on a demo STL inside the final image.
* **2D / wedge** — `blockMesh` only: `front`/`back` patches as `empty` or
  `wedge`.
* **Generate mesh** runs `blockMesh`/`snappyHexMesh`/`cartesianMesh`,
  `checkMesh` and `foamToVTK`. An empty mesh or inverted cells show a red box
  with the reason instead of a crash.
* **Domain** is organised by axis (X, Y, Z) with Min and Max side by side (plus
  Z thickness for 2D/wedge cases). The progress bar stays on the Mesh step even
  after switching step or reloading; it shows the live log tail and warns if
  the worker is offline. The viewport axis gizmo labels both `+` and `−`
  directions; a click on a label aligns the camera to that axis.

### 3. Physics

Choose analysis, compressibility, thermal model, turbulence and material. The
solver follows from the choices: `simpleFoam` (steady incompressible),
`pimpleFoam` (transient incompressible), `rhoSimpleFoam`/`rhoPimpleFoam`
(compressible), `buoyantSimpleFoam`/`buoyantPimpleFoam` (heat transfer),
`pisoFoam`/`icoFoam` for simple transient cases. The `buoyant` solvers accept
Air only in this version. `interFoam` is whitelisted and the backend generates
`alpha.water`, two-phase `transportProperties` and `setFieldsDict`, but the UI
panel to select it and its multiphase parameters is still missing (see
[Known limits](#known-limits)).

### 4. Boundary conditions

Patches come from the mesh (or the generated dictionaries): typically `inlet`,
`outlet`, `walls` and the body named after the STL. A non-existent patch is
rejected with the list of valid patches. `cyclic` is shown among the options
but saving rejects it until the paired patch (`neighbourPatch`) can be
configured: use another type. The **Case patches** chips list every patch of
the case: hovering a chip or a table row highlights the matching faces in the
viewport (inlet = x-min, outlet = x-max, walls = lateral faces), and clicking a
chip opens the dialog prefilled with that patch and a sensible default type
and velocity/pressure.

### 5. Simulation

Check inlet velocity, iterations and *Clean start*, then **Start**. The chart
shows **initial** residuals; **Cancel** stops the whole process group; while a
job runs the case is locked (**409**). Run history lets you reopen a run,
compare two runs and download the PDF report.

### 6. Results

See [Results viewer](#results-viewer).

### 7. Files

**Files** lists everything the generator wrote (`system/controlDict`,
`fvSchemes`, `fvSolution`, `snappyHexMeshDict`, ...), with filter and paging.
You can edit and save a file; saving the configuration again from Mesh/Physics
regenerates the dictionaries and overwrites manual edits. Uploads are blocked
while a job runs; `ui_state.json` is exempt because OpenFOAM never reads it.

## Results viewer

* Scalar/vector fields from the VTK volume converted by the server; the browser
  colours them with adjustable colormap and range (instant).
* Surface, slice plane (0–1 along x/y/z), clip, streamlines (2–30 seeds),
  iso-surface of a field at a chosen value.
* Time slider, manual range to compare runs, PNG screenshot, CSV export of
  **forces** and **residuals**.
* **Forces and coefficients**: Cd, Cl, Cm over time, centre of pressure and
  balance; reference values (velocity, area, density, chord, axes) can be
  edited in the panel. Initial panel values are velocity from the case and
  area = 1 m², density = 1.225 kg/m³, chord = 1 m until you correct them (the
  PDF report also uses area = chord = 1 unless specified).
* **Run comparison**: two archived runs side by side with residuals and forces.
* **PDF report** of the case (mesh, boundary conditions, residuals, Cd/Cl/Cm).
* Dashboard thumbnails are generated by the worker under `xvfb-run`.

## GPU acceleration (experimental)

`docker-compose.gpu.yml` uses `worker/Dockerfile.gpu`
(`nvidia/cuda:13.5.0-devel-ubuntu22.04`) with [OGL](https://github.com/hpsim/OGL).
This path is experimental: its base is not aligned with the main worker image,
cfMesh is not included and timings have not been measured on real GPU hardware.
`scripts/gpu_benchmark.py` compares the `none`/`omp`/`cuda` executors through
the API on a machine with a GPU.

## Real-machine verification

`scripts/real_machine_check.py` runs 14 HTTP checks against the running stack:
health, login, case creation, configuration save, STL upload, real meshing,
mesh quality, solver, residuals, forces/centre of pressure, logs and search,
ZIP download, cleanup. It writes a Markdown report in `reports/`.

```bash
make build && make up
python3 scripts/real_machine_check.py --stl examples/cubo.stl --mesh cfMesh --cleanup
# or, without an STL, a basic blockMesh check:
make check-real
# or with an STL:
make check-real STL=examples/cubo.stl MESH=cfMesh
```

The script reads `.env` for credentials and `API_KEY`, adapts to
`/api/auth/mode`, prints `code` and `params` of structured errors, attaches the
case log tail when a job fails and includes container logs
(`docker compose logs --tail`) when a check fails. For signal crashes (e.g.
`blockMesh` with `rc=-11`, SIGSEGV) it adds hints about ASLR and libraries. A
`SIGSEGV` with no output can also come from a script that passes positional
parameters to `source` of `etc/bashrc`: OpenFOAM forwards `"$@"` to
`config.sh/setup` and, if `$1` still holds the bashrc path, it calls itself
until the stack is exhausted. The worker and test wrapper clears positional
parameters before `source`.

## Troubleshooting

### Setup and startup

| Symptom | Cause and fix |
|---|---|
| `make up` does not respond | `make logs`; check that `.env` has `REDIS_PASSWORD`. |
| `/api/health` reports `worker: false` | The worker did not register: `docker compose logs worker`, often an import error or Redis unreachable. |
| `/api/health` reports `status: degraded` | `disk.writable` is false: the `DATA_ROOT` volume is not writable (permissions/container user). |
| Login always rejected | With `SESSION_COOKIE_SECURE=true` over HTTP the browser does not send the cookie: set it back to `false` or use HTTPS. |
| 403 `csrf.blocked` | You are calling the API from another origin without `X-CSRF-Token` or `X-API-Key`: use a script with the key or add the origin to `CORS_ORIGINS`. |
| 429 on login | Too many attempts: wait for `Retry-After`; behind a proxy set `TRUSTED_PROXIES` so the real client IP is used. |
| User list 403 in the share dialog | Only administrators can list users: a non-admin owner cannot share from the UI today (finding F2 in `ROADMAP.md` §17). |
| English UI but Italian errors | Some error codes are not translated yet in `frontend/src/lib/apiErrors.ts` (finding F7 in `ROADMAP.md` §17). |

### Meshing

| Symptom | Cause and fix |
|---|---|
| 0-cell mesh | `locationInMesh` inside the solid, or domain not intersecting the STL: apply the Geometry suggestions. |
| Job failed with `cartesianMesh: command not found` | Old worker image: rebuild with `docker compose build --no-cache worker`. |
| Job failed with `rc=-11` and empty log | SIGSEGV: check `ldd $(which blockMesh)` with the OpenFOAM environment loaded and that the wrapper does not pass arguments to `source` of bashrc. If it persists, try `sudo sysctl -w vm.mmap_rnd_bits=28` or `setarch $(uname -m) -R <command>`. |
| Upload rejected with `geometry.extension` | Extension outside `ALLOWED_GEOMETRY_EXTENSIONS` (default `.stl,.obj,.vtk,.vtp`). |
| 507 `storage.quota_exceeded` | Raise `MAX_CASE_STORAGE_MB`/`MAX_TOTAL_STORAGE_MB` or delete files/old cases. |

### Simulation and results

| Symptom | Cause and fix |
|---|---|
| Divergence in the first iterations | Reduce non-orthogonality, check inlet values, start with first-order schemes. |
| Nothing in Results | The run failed before `foamToVTK`; read the log in Simulation or download the whole log. |
| No force samples | The `forces` function object is missing or did not run: check Physics/Simulation. |
| Unexpected force coefficients | Area, density and chord in the Forces panel come from the case references (defaults 1, 1.225 and 1 when absent): check the values in Physics. |
| Field min/max do not change with time | The `res-fields` query uses the selected time (F1 fixed in the 17th cycle): check that the time step changed, then reload results. |

## Tests and CI

```bash
# backend (pytest; real integration tests live in backend/tests/integration)
cd backend && pip install -r requirements-dev.txt && pytest tests -q
# worker (thumbnails under a virtual display)
cd worker && pip install -r requirements-dev.txt && xvfb-run -a pytest tests -q
# frontend
cd frontend && npm ci && npm run typecheck && npm run lint && npm test
```

CI (`.github/workflows/ci.yml`) runs: `lint` (`ruff check`, `ruff format --check`
and `mypy` on core modules: `constants`, `errors`, `fsutil`, `case_lock`,
`file_locking`), `backend` (pytest),
`worker` (pytest under `xvfb-run` with coverage on every worker module),
Docker images install from `requirements.lock` (direct pins, shared versions
aligned between backend and worker),
`frontend` (Node 22 and 24: typecheck, eslint, vitest, coverage, build), `e2e`
(Playwright + axe with a real Redis service and a login/session/WebSocket check
via `scripts/check_auth_ws.py`), `openfoam-integration` (OpenFOAM ESI 2406 on
Ubuntu; tests must pass with no skips and failure logs are published as an
annotation), `docker` (compose build), `cfmesh-runtime` (`cartesianMesh` +
`checkMesh` inside the worker image) and the weekly dependency audit.
Integration tests use `OPENFOAM_BASHRC`: without it they are skipped; in CI a
skip is treated as an error.

## Security

* Local accounts (scrypt, `admin`/`user` roles, case sharing, fail-closed
  `users.json` with `.corrupt` backup); Redis session with `ofweb_session`
  HttpOnly cookie, `auth_version` to revoke sessions, IP + username login rate
  limit with backoff, CSRF (`Origin`/`Sec-Fetch-Site` + double-submit token).
* `API_KEY` for scripts/CI with constant-time comparison; WebSocket
  authentication in the first message, never in the URL.
* Every path goes through `safe_join`; case ids are validated.
* Solvers and terminal commands are whitelisted; no shell.
* OpenFOAM dictionary values are typed or whitelisted and re-parsed with
  foamlib.
* Atomic uploads with extension, size and quota limits; configurable CORS;
  security headers; `/docs` disabled in production.
* The terminal is off by default and has no UI.
* Details and threat model: [SECURITY.md](../../SECURITY.md) and
  [DEPLOY.md](DEPLOY.md).

## Project layout

```
backend/   FastAPI API
  app/     main, config, models, constants, errors, security, users, sessions,
           db (SQLite), resources, logging_config, foam_templates/, stl_geometry,
           results_service, case_series, report_pdf
  app/routers/      auth, users, cases, files, geometry, results, terminal,
                    validation, meta, jobs/ (state, locks, reconcile, runs, logs, export, ws)
  tests/   pytest (including test_docs and integration)
worker/    Celery worker
  tasks.py, run_pipeline.py, mesh_pipeline.py, postprocessing.py, terminal.py,
  case_lock.py, file_locking.py, fsutil.py, mesh_export.py, mesh_validation.py,
  thumbnails.py, constants.py, tests/
frontend/  React + Vite + TypeScript + three.js
  src/api, features, components, stores, hooks, lib, i18n, types, __tests__
  e2e/     Playwright (smoke, a11y)
scripts/   setup.sh, backup.sh, cleanup.sh, real_machine_check.py, demo_data.py,
           gpu_benchmark.py, check_auth_ws.py
docs/      it/, en/, images/, archive/
```

## Known limits

* **interFoam**: in the solver whitelist and supported by the backend
  generator (`alpha.water`, two-phase `transportProperties`, `setFieldsDict`),
  but there is no UI panel yet to select it or its `rho2`, `nu2`,
  `surface_tension`, `initial_alpha` fields (finding F5 in `ROADMAP.md` §17).
* **Geometry**: the backend accepts `.stl,.obj,.vtk,.vtp`; preview, repair and
  full analysis work on STL only. The UI still lists STEP among the formats but
  the backend rejects it (finding F3).
* **`cyclic` condition**: offered by the UI but rejected on save until
  `neighbourPatch` can be configured (finding F4).
* **cfMesh**: included in the OpenFOAM ESI v2406 package
  (`openfoam2406-default`); `worker/Dockerfile` checks `cartesianMesh -help` at
  build time and the `cfmesh-runtime` CI job runs `cartesianMesh` + `checkMesh`
  on a demo STL inside the final image. The GPU image does not include it.
* **GPU**: experimental path, not measured on real hardware and not aligned
  with the main worker base image.
* **Results in memory**: the LRU cache is configurable (entries and budget),
  but huge volumes need enough RAM (`mem_limit` 8 GB for the API).
* **Worker**: `--concurrency=2`, so two different cases run in parallel; two
  jobs on the same case are always excluded by the lock. MPI jobs share the
  container's 8 CPUs.
* **Forces**: default area and chord are 1 m and 1 m², density 1.225 kg/m³;
  enter the real reference values of your case (finding F6).
* **Accounts**: managed in Settings → Users (admins only). SSO/LDAP and
  per-file permissions are not supported; sharing from the UI currently
  requires an administrator (finding F2).
* **Project templates**: preset solver, boundary conditions, mesh and initial
  run parameters; review them before generating.
* **Errors and language**: UI and documentation are bilingual IT/EN; backend
  `detail` messages are in Italian and the frontend translates the `code` for
  codes mapped in `apiErrors.ts` (~20 backend codes are missing, finding F7).
* **Real verification**: Docker, OpenFOAM, cfMesh, GPU and a browser are not
  available in the development VM; real checks are Phase G of the 15th cycle
  (`ROADMAP.md` and archive).
