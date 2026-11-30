# OpenFOAM Web UI — user and operator guide

[![CI](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml/badge.svg)](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml)

*[🇮🇹 Leggi in italiano](../it/README.md)*

A web interface for running [OpenFOAM](https://www.openfoam.com/) CFD
simulations without touching a terminal: create a case, upload the
geometry, configure physics and boundary conditions, generate the mesh,
run the simulation, and inspect the results in the browser — including
slices, iso-surfaces and streamlines computed client-side.

The project targets a **local or self-hosted, single-user** deployment.
Its security model and limits are described in [Security](#security).

## Table of contents

1. [Features](#features)
2. [Architecture at a glance](#architecture-at-a-glance)
3. [Requirements](#requirements)
4. [Installation](#installation)
5. [Configuration](#configuration)
6. [Workflow](#workflow)
7. [Results and visualisation](#results-and-visualisation)
8. [Exports](#exports)
9. [Testing](#testing)
10. [Security](#security)
11. [Troubleshooting](#troubleshooting)
12. [Project structure](#project-structure)
13. [Documentation](#documentation)
14. [Known limitations](#known-limitations)

## Features

- **Cases** — create, clone, delete; metadata, run history (with per-run
  delete), search and pagination.
- **Geometry** — STL/OBJ/VTK/VTP upload, in-browser 3D preview,
  watertightness checks and bounding box. The STL file name determines
  the `snappyHexMesh` patch name. Server-side analysis
  (`GET /cases/{id}/geometry`) computes volume, surface area, **frontal
  area** (silhouette projected on the y-z plane), characteristic length
  and how the surface closes (open edges, non-manifold edges, flipped
  normals, duplicate triangles); from there L is applied to the physics
  panel in one click and the repair writes `<name>_repaired.stl`
  without touching the original.
- **Domain sizing** — *Domain → Compute from model* derives the
  computational box from the STL bounding box with the usual external
  aero ratios (1 reference length upstream, 3 downstream, 1 laterally),
  and reports the **blockage ratio** so an over-tight tunnel is visible
  before the run. The proposal is editable.
- **Physics** — steady/transient, incompressible/compressible,
  isothermal or heat transfer. The solver is derived from these choices
  and shown in the physics panel. Compressible and heat-transfer
  solvers use air with a perfect-gas model (other fluids are rejected
  explicitly rather than silently generating wrong thermodynamics).
- **Boundary conditions** — per-patch U, p, T, k/omega/epsilon/nuTilda
  with presets. Validated in the browser and, authoritatively, on the
  server: every boundary must name an existing patch **and** every mesh
  patch must have a boundary condition.
- **Pressure** — in incompressible cases `p` is the kinematic pressure
  (p/ρ, m²/s²); in compressible ones (`rho*`, `buoyant*`) the UI asks
  for a gauge pressure in pascal and the generator writes the absolute
  pressure (`value + 101325`, so 0 = 1 atm) into `0/p` and `0/p_rgh`.
- **Aerodynamic estimates** — Reynolds number, flow regime and the first
  cell height for y+ = 1/30 (flat-plate correlation), with **editable**
  velocity, reference length and viscosity and the assumptions spelled
  out. Informative only: they never change the configuration.
- **Meshing** — `blockMesh`, `snappyHexMesh` and `cfMesh`
  (`cartesianMesh`), distance-based and box-based refinement, boundary
  layers, editable `locationInMesh`, `checkMesh` quality gates (zero
  cells, inverted cells, excessive skewness/non-orthogonality stop the
  run with a reason). See [MESHING.md](MESHING.md).
- **External aerodynamics with cfMesh** — `cfmesh_domain = external`
  builds one STL where the domain box is split into `inlet` (x-min) and
  `outlet` (the other five faces) and the object becomes `walls`,
  because `cartesianMesh` meshes the volume *bounded* by the surface.
  `changeDictionary` then fixes the patch types. Verified on a 1 m cube:
  3348 fluid cells (3456 would be the solid), `checkMesh` OK, patches
  `inlet`/`outlet` = `patch`, `walls` = `wall`.
- **Solvers** — `simpleFoam`, `pimpleFoam`, `pisoFoam`, `icoFoam`,
  `rhoSimpleFoam`, `rhoPimpleFoam`, `buoyantSimpleFoam`,
  `buoyantPimpleFoam`; serial or `mpirun`. Multiphase solvers are not
  supported.
- **Turbulence** — k-ω SST, k-ε (and variants), Spalart-Allmaras. The
  generator writes the fields each model needs (`k`/`omega`,
  `k`/`epsilon`, `nuTilda`) plus `nut`.
- **Monitoring** — live logs over a WebSocket (HTTP polling as
  fallback), one tab per `log.<step>`, error highlighting, residuals
  chart, current step, duration, cancellation that kills the whole
  process group.
- **Results** — two native browser viewers plus the Trame one:
  - *Surfaces*: boundary `.vtp` files, field colouring, clip plane,
    screenshot (PNG), time animation;
  - *Volume*: internal `.vtu` file, cross-section, iso-surface and
    streamlines, with the same colour scale.
  See [RESULTS.md](RESULTS.md).
- **Exports** — case ZIP, forces/moments CSV, residuals CSV.

## Architecture at a glance

Four Docker services and a shared data volume, no reverse proxy:

| Service | Role | Port |
|---|---|---|
| `api` | FastAPI; also serves the compiled React frontend | 8000 |
| `worker` | Celery (`--pool=solo`); runs `blockMesh`, `snappyHexMesh`, `cartesianMesh`, solvers, `foamToVTK` inside the OpenFOAM image | – |
| `viz` | trame + PyVista results viewer, read-only mount | `VIZ_PORT` (8081) |
| `redis` | Celery broker/backend, job cancellation flag, sessions | – |

The API writes the OpenFOAM dictionaries; the worker executes them. The
case lifecycle, the data layout and the design rationale are in
[ARCHITECTURE.md](ARCHITECTURE.md).

## Requirements

| Component | Notes |
|---|---|
| Docker + Compose plugin | `docker compose version` |
| Node.js 20 LTS + npm | needed on the host to build the frontend |
| RAM / CPU | the worker is capped at 16 GB / 8 CPUs in `docker-compose.yml`; adjust to your machine |
| Disk | the worker image ships OpenFOAM (several GB) plus cases |
| Network | the first worker build downloads OpenFOAM from `dl.openfoam.com` |

Python and OpenFOAM do **not** need to be installed on the host.

On Windows use WSL2 with Docker Desktop and keep the repository inside
the Linux filesystem (not `/mnt/c`).

## Installation

```bash
git clone https://github.com/serpis172/openfoam-webui.git
cd openfoam-webui

cp .env.example .env
# setup.sh generates REDIS_PASSWORD if it is still the example value.
# Set API_KEY only if you want the API lock (see Security).

bash scripts/setup.sh
```

`setup.sh` installs the frontend dependencies, builds the bundle with
the values it reads from `.env` (`API_KEY` → `VITE_API_KEY`,
`VITE_VIZ_URL`), prepares the data directories and starts the stack. The
same steps are available as `make frontend`, `make up` and `make down`.

Development without Docker (API + Vite + Celery on the host) requires a
local OpenFOAM installation and Redis; point `DATA_ROOT`,
`OPENFOAM_BASHRC` and `REDIS_URL` at them, then:

```bash
# API
cd backend && uvicorn app.main:app --reload --port 8000
# worker
cd worker && celery -A tasks worker --loglevel=info --pool=solo
# frontend (proxies /api to localhost:8000)
cd frontend && npm run dev
```

## Configuration

All settings are read from `.env` by `backend/app/config.py`
(`pydantic-settings`); unknown variables are ignored. Variables marked
*build-time* are baked into the frontend bundle and require a rebuild.

| Variable | Default | Meaning |
|---|---|---|
| `DATA_ROOT` | `/data` | cases live in `$DATA_ROOT/cases`; the API, worker and viz all read this one value |
| `REDIS_PASSWORD` | – | in Docker the `REDIS_URL` is derived from it; alphanumeric only |
| `REDIS_URL` | `redis://redis:6379/0` | direct override (host development) |
| `OPENFOAM_BASHRC` | `/opt/openfoam2406/etc/bashrc` | environment script sourced by every step; if it is missing the worker also looks in `/usr/lib/openfoam/openfoam*/etc/bashrc` and `/opt/openfoam*/etc/bashrc` |
| `DEFAULT_PROCESSORS` | `4` | processors for a new case |
| `MAX_UPLOAD_MB` | `2048` | upload limit, enforced while streaming |
| `MAX_CASES` | `100` | case limit |
| `JOB_TIMEOUT_SECONDS` | `86400` | timeout for a single OpenFOAM step |
| `ENABLE_TERMINAL` | `false` | enables the allow-listed terminal endpoint |
| `CORS_ORIGINS` | `*` | comma-separated origins; credentials are only allowed with explicit origins |
| `ALLOWED_GEOMETRY_EXTENSIONS` | `.stl,.obj,.vtk,.vtp` | accepted extensions in `constant/triSurface` |
| `API_KEY` | empty | if set, every `/api` call needs `X-API-Key` (or a session) |
| `AUTH_MODE` | `auto` | `auto` enables login as soon as a password exists; `off` disables it; `password` forces it |
| `AUTH_USERNAME` | `admin` | the single configured user |
| `AUTH_PASSWORD` | empty | plain password (hashed in memory at startup) |
| `AUTH_PASSWORD_HASH` | empty | `scrypt$n$r$p$salt$hash`, an alternative to the plain value |
| `SESSION_TTL_HOURS` | `12` | session lifetime in Redis |
| `SESSION_COOKIE_SECURE` | `false` | set to true only behind HTTPS, otherwise the browser never sends the cookie |
| `VIZ_PORT` | `8081` | published port of the Trame viewer |
| `VITE_VIZ_URL` | empty | *build-time*: absolute URL of the Trame viewer when it is not `<page host>:8081` |
| `VITE_API_KEY` | from `API_KEY` | *build-time*: lets the static bundle send `X-API-Key` |

## Workflow

The project workspace is a sequence of pages; each one saves the same
`config.json` and the server is the source of truth (opening a project
hydrates the wizard from it).

1. **Geometry** — upload the STL, check the preview, watertightness and
   bounding box, then press **Use** so the file becomes
   `mesh.stl_file`. Without this selection `snappyHexMesh`/`cfMesh`
   cannot start (the UI says so before queueing a job).
2. **Mesh** — pick the mesher, then:
   - *Domain* — type Min/Max, or press **Compute from model** and adjust
     the upstream/downstream/lateral/vertical ratios (in reference
     lengths) before applying the proposal;
   - *Base cell size* — the slider drives the cell counts of the domain;
   - *Surface refinement* and *distance bands*/ *refinement regions* —
     near-wall refinement and wake boxes;
   - *Boundary layers*, first-layer thickness, growth ratio;
   - *cfMesh only*: internal/external domain and an optional
     `minCellSize`.
   Press **Generate mesh** to run only meshing + `checkMesh` + preview.
   The quality gate blocks a run on a zero-cell or inverted mesh and
   writes the reason to `mesh_report.json`.
3. **Physics** — analysis type, compressibility, thermal model; the
   solver follows the combination. Reference values feed the estimates
   and the inlet velocity.
4. **Boundary conditions** — one entry per mesh patch; the list follows
   the mesher (external cfMesh has exactly `inlet`, `outlet`, `walls`).
5. **Run** — **Start simulation** saves the current configuration,
   queues the job and shows logs/residuals live. Runs can be cancelled
   (process group killed) and removed from the history (files are kept).
6. **Results** — see below.

## Results and visualisation

`foamToVTK -ascii` writes, for every saved time:

```
VTK/<case>_<time>/internal.vtu          internal field
VTK/<case>_<time>/boundary/<patch>.vtp  boundary patches
```

The **Results** page offers three views:

| View | Reads | What you can do |
|---|---|---|
| Surfaces (patch) | `.vtp` | choose patch file and field, X clip plane, colour range, screenshot PNG, animation over saved times |
| Volume | `.vtu` | cross-section on X/Y/Z, iso-surface at a chosen value, streamlines seeded on the inlet face |
| Trame | both (PyVista) | full ParaView-like interaction in a separate service |

Both native viewers share one palette (mint → neutral → salmon) and one
colour-range control: **full min/max** or **2–98% percentiles**, which
keeps a single out-of-scale wall cell from flattening the whole map.

Details, algorithms and their limits are in [RESULTS.md](RESULTS.md).

## Exports

| Export | Endpoint | Content |
|---|---|---|
| Case ZIP | `GET /api/files/{id}/download-all` | every file of the case |
| Forces CSV | `GET /api/jobs/case/{id}/export/forces.csv` | `time, fx..fz, mx..mz` from `postProcessing/forces/*/forces.dat` (pressure + viscous + porous summed) |
| Residuals CSV | `GET /api/jobs/case/{id}/export/residuals.csv` | one sample per row, one field per column; shorter series leave empty cells instead of repeating a value |
| Dashboard thumbnail | `GET /api/jobs/case/{id}/thumbnail` | PNG of the mid-domain section rendered by the worker at the end of a run (pyvista); `404` when the run did not produce one |

The CSV is generated on the server because the sources are files the
browser does not have; downloads go through `axios` so the API key
header travels with the request.

## Testing

```bash
cd backend  && python -m pytest tests -q     # 176 passed, 28 skipped
cd worker   && python -m pytest tests -q     # 51 passed
cd frontend && npx tsc --noEmit              # clean
cd frontend && npm run lint                  # 0 errors, 0 warnings
cd frontend && npm test                      # 30 passed (Vitest)
cd frontend && npm run build                 # production bundle
```

The 28 skipped backend tests are the real-OpenFOAM integration suite
(`backend/tests/integration/`), which needs `OPENFOAM_BASHRC`; CI runs
them in the `openfoam-integration` job against OpenFOAM v2406.

## Security

- **Single account.** Sessions authenticate the one user configured with
  `AUTH_USERNAME`/`AUTH_PASSWORD(_HASH)`; there is no user database and
  no roles. `API_KEY` remains valid for scripts and CI even with the
  login enabled.
- **Sessions.** Login creates a random token in Redis with a TTL,
  returned as an `HttpOnly` + `SameSite=Lax` cookie. Logout deletes the
  key, so the session is revoked server-side, not just forgotten by the
  browser. Failed logins are rate-limited per IP. If Redis is
  unreachable the session store falls back to memory (single-process
  deployments only).
- **Generated dictionaries.** Solver names, turbulence models, patch
  types and patch names are validated against allow-lists before they
  become OpenFOAM syntax or an `argv[0]`. The worker repeats the
  solver allow-list because `config.json` can be edited by hand.
- **Files.** Every path goes through `safe_join`; the case root cannot be
  deleted through the file API; uploads are size-limited while
  streaming.
- **Terminal** is disabled by default; when enabled it only runs five
  allow-listed commands with fixed arguments, as a Celery job.
- **Deployment.** Put it behind a TLS reverse proxy before exposing it
  to a network: the app itself speaks plain HTTP.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Every API call returns 401 | `API_KEY` is set but the bundle was built without it: rebuild with `make frontend` |
| Login appears to do nothing | `SESSION_COOKIE_SECURE=true` on plain HTTP: the browser drops the cookie |
| `Job failed: Ambiente OpenFOAM non trovato` | `OPENFOAM_BASHRC` points nowhere and no standard installation was found; fix the path or rebuild the worker |
| Meshing fails with `command not found` (exit 127) | same as above: the environment script was never sourced |
| Mesh has 0 cells | `locationInMesh` is inside the solid or outside the domain; in external cfMesh the domain may not contain the object |
| Solver stops with `Cannot find patchField entry` | a mesh patch has no boundary condition; the API now rejects this before queueing |
| `Simulazione già in corso su questo caso` | a Redis lock is held by another job (or a job died within its timeout); wait for it to expire or cancel the job |
| Viewer says "Nessun risultato VTK" | `foamToVTK` has not run yet: run the simulation, or press *Refresh* after it finished |
| Volume view is empty | the case was written with binary VTK; the worker always uses `-ascii`, so regenerate the results |
| Animation button disabled | only one time was saved: lower `write_interval` or raise `end_time` |

## Project structure

```
backend/app/            FastAPI app: models, dictionaries, routers, security
backend/app/foam_templates/   OpenFOAM field writers (foamlib)
backend/app/cfmesh_domain.py  external cfMesh domain (box + object cavity)
backend/app/domain_auto.py    domain sizing from the STL bounding box
backend/app/case_series.py    forces/residuals parsing and CSV export
worker/                 Celery tasks, locking, mesh preview (PyVista)
viz/                    trame viewer (read-only)
frontend/src/lib/       mapping, VTK parsers (vtp/vtu), volume algorithms
frontend/src/components/viewport/  three.js viewers
docs/                   this documentation (it/en)
AUDIT.md                technical audit and change log
```

## Documentation

| Document | Content |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | services, case lifecycle, data layout, validation layers |
| [MESHING.md](MESHING.md) | the three meshers, patches, external domain, refinement, quality gates |
| [RESULTS.md](RESULTS.md) | VTK files, viewers, volume algorithms, colour range, exports |
| [API.md](API.md) | endpoint reference, WebSocket protocol, examples |
| [../it/README.md](../it/README.md) | Italian version of this guide |
| [../../AUDIT.md](../../AUDIT.md) | audit findings, verification record, known limitations |

## Known limitations

1. **Single user, no roles** — one account, no per-case ownership.
2. **No database** — case metadata is JSON on disk; concurrent edits by
   several API workers are not supported.
3. **One job at a time** — worker concurrency is 1; CPU/RAM are not
   partitioned per job.
4. **Client-side volume post-processing** — slice/iso/streamlines are
   computed in the browser from ASCII `.vtu` files. A multi-million-cell
   case produces a file that is slow to download and parse; for those,
   use Trame (or `foamToVTK` on a subset).
5. **Approximations in the volume view** — the streamline field uses
   inverse-distance interpolation over nearby vertices rather than
   per-cell barycentric interpolation, and cells are clipped with a
   convex-polygon assumption.
6. **Shared Trame state** — one trame process: all tabs see the same
   loaded case and camera.
7. **No end-to-end browser suite** — the UI flow is covered by
   typecheck, build and unit tests, not by Playwright.
