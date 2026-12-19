# OpenFOAM Web UI — User manual

> 🇮🇹 [Versione italiana](../it/README.md) · [Tutorial](TUTORIAL.md) · [Architecture](ARCHITECTURE.md) · [API](API.md) · [Deploy](DEPLOY.md)

OpenFOAM Web UI is a self-hosted web application for setting up, running and
inspecting [OpenFOAM](https://www.openfoam.com/) simulations from a browser. It
covers external aerodynamics and heat transfer: steady and transient,
incompressible and compressible, isothermal and buoyant cases, up to LES/DES and
two-phase flow with `interFoam`.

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
9. [Real-machine check](#real-machine-check)
10. [Troubleshooting](#troubleshooting)
11. [Tests and CI](#tests-and-ci)
12. [Security](#security)
13. [Project structure](#project-structure)
14. [Known limitations](#known-limitations)

## Features

| Area | What you get |
|---|---|
| Workspace | Three panels: step tree with status icons, persistent 3D viewport, resizable properties panel. State is saved per project (`ui_state.json`) with a debounce and restored on reload. |
| Geometry | STL/OBJ/VTK/VTP upload, preview, statistics, **analysis** (watertightness, frontal area, units check), **repair**, Reynolds number, turbulence-model suggestion, first-cell height for y⁺ = 1 and 30, suggested domain/cells and **safe `locationInMesh`**. |
| Meshing | `blockMesh`, `snappyHexMesh` (surface/volume refinement, distance refinement, refinement boxes, boundary layers) and `cfMesh` (`cartesianMesh`, internal or external domain). **2D** and **wedge** options with `blockMesh` only. `checkMesh` parsing; degenerate meshes reported as invalid. cfMesh is included in the OpenFOAM ESI v2406 package (`openfoam2406-default`), `worker/Dockerfile` checks `cartesianMesh -help` at build time, and the `cfmesh-runtime` CI job runs `cartesianMesh` + `checkMesh` on a demo STL inside the final worker image; cfMesh is verified at runtime, not only at build. |
| Physics | Steady/transient, incompressible/compressible, isothermal/heat transfer, laminar, k-ω SST, k-ε, Spalart–Allmaras, LES (`WALE`, `Smagorinsky`) and DES (`kOmegaSSTDES`, `SpalartAllmarasDES`), material library, gravity, two-phase `interFoam`. |
| Boundary conditions | Per-patch editor validated against the patches that really exist (HTTP 422 with the list of available patches otherwise). |
| Solver | Whitelisted solvers, serial or MPI (`decomposePar`/`reconstructPar`), cooperative process-group cancel, timeout, per-case Redis lock. |
| Monitoring | Live log and *initial* residual chart over WebSocket (20 s heartbeat, backoff reconnect, polling fallback), run history with persisted state. The Dashboard also shows machine **resources**: CPU per core and per physical package (multi-CPU), RAM, GPU (usage, VRAM, temperature, power) and `DATA_ROOT` disk (`GET /api/meta/resources`). |
| Results | Server-side slice, clip, streamlines, isosurface, colormaps, time slider, screenshot, CSV export, automatic dashboard thumbnails. **Forces** panel with Cd/Cl/Cm, centre of pressure and balance; **two-run comparison** and **PDF report**. |
| Files | File browser, plain-text editor for any dictionary, case ZIP download (excluding `VTK/` and `processor*/`), CSV export of forces and residuals. |
| Access and language | Local accounts with `admin`/`user` roles, case sharing, login with HttpOnly session cookie, session in Redis (in-memory fallback), scrypt hash, rate-limited login with backoff, logout. UI and documentation in **Italian and English** (language selector at the top); structured errors `{detail, message, code, params}` translated by the frontend. |

## Requirements

| Item | Version |
|---|---|
| Docker + Docker Compose plugin | 24+ / v2 |
| Node.js (frontend development and tests only) | 22.12+ or 24 LTS |
| RAM | 8 GB minimum, 16 GB+ recommended above ~5 M cells |
| Disk | 10 GB for images + space for cases |
| Browser | Recent Chrome, Edge or Firefox with WebGL 2 |

The worker image is based on **Ubuntu 26.04** with **OpenFOAM ESI v2406**
(`openfoam2406-default`). OpenFOAM Foundation versions (e.g. 11) are **not**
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
the stack. Open <http://localhost:8000>; if you set `AUTH_PASSWORD`, log in as
`AUTH_USERNAME` (default `admin`).

### Windows (WSL2)

1. Install **Docker Desktop** and enable *Use the WSL 2 based engine* and the
   integration with your Ubuntu distribution.
2. Clone the repository **inside the Linux filesystem** (`~/openfoam-webui`), not
   under `/mnt/c`: bind mounts on `/mnt/c` are slow and break file watching.
3. Run the commands from the Linux section.

### Updating

```bash
git pull
docker compose up -d --build
```

Data lives in the `cases` Docker volume and survives rebuilds. If a release
removes Python files, rebuild with `--no-cache` to avoid stale modules.

## Configuration

All settings are environment variables read from `.env`; `.env.example`
documents each one.

| Variable | Default | Meaning |
|---|---|---|
| `REDIS_PASSWORD` | — (required) | Redis password, alphanumeric only (embedded in a URL). |
| `API_KEY` | empty | Key for scripts and CI (`X-API-Key`, first WebSocket message). When set, the UI requires an account. Never embedded in the JS bundle. |
| `AUTH_MODE` | `auto` | `auto` enables login as soon as a password exists, `password` forces it, `off` disables it. |
| `AUTH_USERNAME` / `AUTH_PASSWORD` / `AUTH_PASSWORD_HASH` | `admin` / empty | Bootstrap admin account; `_HASH` accepts a precomputed scrypt hash. |
| `SESSION_TTL_HOURS` / `SESSION_COOKIE_SECURE` | `12` / `false` | Session lifetime; `true` only with HTTPS. |
| `TRUSTED_PROXIES` | empty | Trusted reverse proxy IPs/CIDRs for `X-Forwarded-For` in rate limiting. |
| `CSRF_ENABLED` | `true` | CSRF check on POST/PUT/PATCH/DELETE. |
| `CORS_ORIGINS` | empty | Allowed browser origins, comma separated; `*` only in development. |
| `APP_ENV` | `development` | `production` requires `API_KEY`, a credential and CORS without `*`, closes `/docs`, adds HSTS. |
| `DATA_ROOT` | `/data` | Cases, `users.json`, reports and `webui.db` (SQLite index; compose uses `/data`, `cases` volume). |
| `DATABASE_ENABLED` / `DATABASE_PATH` | `true` / empty | SQLite index of cases/runs (`DATA_ROOT/webui.db` by default); `false` falls back to `case.json` only. |
| `LOG_FORMAT` | `text` | `json` emits JSON logs with `request_id` (`X-Request-ID` header). |
| `MIN_FREE_MB` | `1024` | Below this free space `/api/health` reports `disk.low_space`. |
| `MAX_UPLOAD_MB` / `MAX_CASES` | `2048` / `100` | Single file limit and maximum number of cases. |
| `MAX_CASE_STORAGE_MB` / `MAX_TOTAL_STORAGE_MB` | `4096` / `0` | Storage quotas (0 = unlimited); beyond them uploads answer **507**. |
| `RESULTS_CACHE_MAX_ENTRIES` / `RESULTS_CACHE_BUDGET_MB` | `4` / `1024` | API LRU cache for VTK meshes. |
| `CASE_TTL_DAYS` / `CASE_CLEANUP_INTERVAL_SECONDS` | `30` / `3600` | Automatic cleanup of old cases in the worker beat and interval between runs (0 = disabled). |
| `JOB_TIMEOUT_SECONDS` / `JOB_RATE_LIMIT_PER_MINUTE` | `86400` / `10` | Job timeout and maximum launches per case per minute (**429**). |
| `DEFAULT_PROCESSORS` | `4` | Default MPI processor count. |
| `ENABLE_TERMINAL` | `false` | Terminal with a fixed whitelist. |
| `ALLOWED_GEOMETRY_EXTENSIONS` | `.stl,.obj,.vtk,.vtp` | Allowed geometry extensions for upload and repair. |

## The workspace

* **Header** — IT/EN language selector, save status (*Saved* / *Saving…*),
  theme, command palette (`Ctrl+K`), user entry (admin) and logout.
* **Left — step tree.** Geometry → Mesh → Physics → Boundary conditions →
  Simulation → Results → Files. Icons: done, warning (invalid mesh, failed run),
  spinner for running jobs, to do.
* **Centre — viewport.** Always visible: STL with domain and seed, generated
  mesh or results. Toolbar: wireframe, domain/seed overlay, reset view, PNG
  screenshot.
* **Right — properties.** Form for the current step, resizable.

## Step-by-step reference

### 1. Geometry

Upload a geometry file (drag & drop). **Analysis and suggestions**:

1. Enter the free-stream velocity (flow along **+X**).
2. **Analyse** → metrics, Reynolds number, regime, suggested turbulence model,
   first-cell height, blockage and warnings (open surface, inverted normals,
   millimetre-like units).
3. **Repair** closes small holes, fixes normals and removes degenerate faces;
   the original is kept in `constant/triSurface/.original/`.
4. **Apply suggestions** fills domain, cells, surface refinement, first-layer
   thickness, turbulence model and seed point.

### 2. Mesh

* **blockMesh** — uniform structured box, no STL required.
* **snappyHexMesh** — castellated + snap (+ layers) around the STL. The seed
  point (`locationInMesh`) must be in the fluid and outside the solid.
* **cfMesh** — `cartesianMesh` from the STL, internal or external domain,
  maximum and minimum cell size. The binary is included in the OpenFOAM ESI
  v2406 package (`openfoam2406-default`); `worker/Dockerfile` checks
  `cartesianMesh -help` at build time and the `cfmesh-runtime` CI job runs
  `cartesianMesh` + `checkMesh` on a demo STL inside the final image.
* **2D / wedge** — with `blockMesh` only: `front`/`back` patches of type
  `empty` or `wedge`.
* **Generate mesh** runs `blockMesh`/`snappyHexMesh`/`cartesianMesh`,
  `checkMesh` and `foamToVTK`. An empty or inverted mesh shows a red box with the
  reason, never a crash.

### 3. Physics

Choose analysis, compressibility, thermal model, turbulence and material. The
solver follows from these choices (`simpleFoam`, `pimpleFoam`, `rhoSimpleFoam`,
`rhoPimpleFoam`, `buoyantSimpleFoam`, `buoyantPimpleFoam`, `interFoam`, ...).
For `interFoam` the generator writes `alpha.water`, two-phase
`transportProperties` and `setFieldsDict`, and runs `setFields` before the
solver.

### 4. Boundary conditions

Patches come from the mesh (or the generated dictionaries): typically `inlet`,
`outlet`, `walls` and the body named after the STL. A missing patch is rejected
with the list of valid ones.

### 5. Simulation

Check inlet velocity, iterations and *Start from scratch*, then **Start**. The
chart shows **initial** residuals; **Cancel** stops the whole process group;
while a job runs the case is locked (**409**). Run history lets you reopen a
run, compare two runs and download the PDF report.

### 6. Results

See [Results viewer](#results-viewer).

### 7. Files

**Files** lists everything the generator wrote (`system/controlDict`,
`fvSchemes`, `fvSolution`, `snappyHexMeshDict`, ...). You can edit and save a
file; saving the configuration again from Mesh/Physics regenerates the
dictionaries and overwrites manual edits. Uploads are blocked while a job runs;
`ui_state.json` is exempt because OpenFOAM never reads it.

## Results viewer

* Scalar/vector fields from the VTK volume converted by the server; the browser
  colours them with adjustable colormap and range (instant).
* Surface, cut plane (position 0–1 along x/y/z), clip, streamlines (2–30 seeds),
  isosurface of a field at a chosen value.
* Time slider, manual range to compare runs with the same colour scale, PNG
  screenshot, CSV export of **forces** and **residuals**.
* **Forces and coefficients**: Cd, Cl, Cm over time, centre of pressure and
  balance; references (velocity, area, density, chord, axes) can be corrected in
  the panel.
* **Run comparison**: two archived runs with residuals and forces side by side.
* **PDF report** of the case (mesh, boundary conditions, residuals, Cd/Cl/Cm).
* Dashboard thumbnails are generated by the worker under `xvfb-run`.

## GPU acceleration (experimental)

`docker-compose.gpu.yml` uses `worker/Dockerfile.gpu`
(`nvidia/cuda:13.5.0-devel-ubuntu22.04`) with [OGL](https://github.com/hpsim/OGL).
It is experimental: the base is not aligned with the main worker image, cfMesh is
not included and timings have not been measured on real GPU hardware.
`scripts/gpu_benchmark.py` compares `none`/`omp`/`cuda` executors through the
API on a GPU machine.

## Real-machine check

`scripts/real_machine_check.py` runs 14 HTTP checks against the started stack:
health, login, case creation, configuration save, STL upload, real meshing, mesh
quality, solver, residuals, forces/centre of pressure, logs and search, ZIP
download, cleanup. It writes a Markdown report to `reports/`.

```bash
make build && make up
python3 scripts/real_machine_check.py --stl examples/cubo.stl --mesh cfMesh --cleanup
# or, without an STL, a basic blockMesh check:
make check-real
# or with an STL:
make check-real STL=examples/cubo.stl MESH=cfMesh
```

The script reads `.env` for credentials and `API_KEY`, adapts to
`/api/auth/mode`, prints the `code` and `params` of structured errors, attaches
the case log tail when a job fails and includes container logs
(`docker compose logs --tail`) when a check fails. For signal crashes (e.g.
`blockMesh` with `rc=-11`, SIGSEGV) it adds hints about ASLR and libraries. An
empty-output `SIGSEGV` can also come from a script that passes positional
arguments to `source` of `etc/bashrc`: OpenFOAM forwards `"$@"` to
`config.sh/setup` and, if `$1` is still the bashrc path, it sources itself
until the stack overflows. The worker and test wrapper clears positional
arguments before `source`.

## Troubleshooting

### Setup and startup

| Symptom | Cause and fix |
|---|---|
| `make up` does not answer | `make logs`; check that `.env` has `REDIS_PASSWORD`. |
| `/api/health` shows `worker: false` | The worker did not register: `docker compose logs worker`; often an import error or unreachable Redis. |
| Login always rejected | With `SESSION_COOKIE_SECURE=true` over HTTP the cookie is not sent: set it back to `false` or use HTTPS. |
| 403 `csrf.blocked` | You are calling the API from another origin without `X-CSRF-Token` or `X-API-Key`: use a key-based script or add the origin to `CORS_ORIGINS`. |

### Meshing

| Symptom | Cause and fix |
|---|---|
| Mesh with 0 cells | `locationInMesh` inside the solid or domain not intersecting the STL: apply the Geometry suggestions. |
| Job failed with `cartesianMesh: command not found` | Old worker image: rebuild with `docker compose build --no-cache worker`. |
| Job failed with `rc=-11` and an empty log | SIGSEGV: check `ldd $(which blockMesh)` with the OpenFOAM environment loaded and that the wrapper does not pass arguments to `source` of bashrc. If it still fails, try `sudo sysctl -w vm.mmap_rnd_bits=28` or `setarch $(uname -m) -R <command>`. |
| 507 `storage.quota_exceeded` | Raise `MAX_CASE_STORAGE_MB`/`MAX_TOTAL_STORAGE_MB` or delete files/old cases. |

### Simulation

| Symptom | Cause and fix |
|---|---|
| Divergence in the first iterations | Reduce non-orthogonality, check inlet values, start with first-order schemes. |
| Nothing in Results | The run failed before `foamToVTK`; read the log in Simulation or download the whole log. |
| Forces with no samples | The `forces` function object is missing or did not run: check Physics/Simulation. |

## Tests and CI

```bash
# backend (pytest; real integration tests live in backend/tests/integration)
cd backend && pip install -r requirements-dev.txt && pytest tests -q
# worker (thumbnails under a virtual display)
cd worker && pip install -r requirements-dev.txt && xvfb-run -a pytest tests -q
# frontend
cd frontend && npm ci && npm run typecheck && npm run lint && npm test
```

CI (`.github/workflows/ci.yml`) runs `lint` (ruff), `backend` (80% coverage
threshold), `worker` (coverage over every Python module of the worker, 85%
threshold), `frontend` on Node 22 and 24, OpenFOAM ESI 2406 integration tests,
Playwright + axe e2e, Docker build and the weekly dependency audit. The
`openfoam-integration` job runs on Ubuntu with OpenFOAM from the official
repository; if the tests fail, the log excerpt is published as a run
annotation. Integration tests use `OPENFOAM_BASHRC`: without it they are
skipped; in CI a skip is treated as a failure.

## Security

* Optional login with local accounts (scrypt, `admin`/`user` roles, case
  sharing); Redis session with HttpOnly cookie, `auth_version` to revoke
  sessions, per-IP+username rate limit with backoff, CSRF.
* `API_KEY` for scripts/CI with constant-time comparison; WebSocket
  authenticates with the first message, never in the URL.
* Every path goes through `safe_join`; case ids are validated.
* Solvers and terminal commands are whitelisted; no shell.
* OpenFOAM dictionary values are typed or whitelisted and re-parsed with
  foamlib.
* Atomic uploads with extension, size and quota limits; configurable CORS;
  security headers; `/docs` closed in production.
* The terminal is **off by default**.

## Project structure

```
backend/   FastAPI app (routers, models, foam_templates/, stl_geometry.py, results_service.py)
worker/    Celery worker (tasks.py, pipelines, postprocessing, lock, mesh export, thumbnails)
frontend/  React + Vite + three.js (features, stores, hooks, IT/EN i18n)
scripts/   setup.sh, backup.sh, cleanup.sh, real_machine_check.py, demo_data.py, gpu_benchmark.py
docs/      it/, en/, images/, archive/
```

## Known limitations

* **cfMesh**: included in the OpenFOAM ESI v2406 package
  (`openfoam2406-default`); `worker/Dockerfile` checks `cartesianMesh -help` at
  build time and the `cfmesh-runtime` CI job runs `cartesianMesh` + `checkMesh`
  on a demo STL inside the final image. The GPU image does not include it.
* **GPU**: experimental path not measured on real hardware and not aligned with
  the worker image base.
* **Results in memory**: the LRU cache is configurable (entries and budget), but
  very large volumes need enough RAM (`mem_limit` 8 GB for the API).
* **Worker**: `--concurrency=2`, so two different cases run in parallel; two jobs
  on the same case are always excluded by the lock. MPI jobs share the
  container's 8 CPUs.
* **Accounts**: managed in Settings → Users (admins only). SSO/LDAP and per-file
  permissions require an authenticating reverse proxy; there are no named
  selections or per-region refinement from the 3D viewport.
* **Project templates**: change the solver and initial physics only; boundary
  conditions and mesh are not pre-filled and must be reviewed before generating.
* **Language**: UI and documentation are bilingual IT/EN; backend `detail`
  messages stay in Italian (the frontend uses `code` to translate them).
