# OpenFOAM Web UI

[![CI](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml/badge.svg)](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml)

*[🇮🇹 Leggi in italiano](../it/README.md)*

A web interface for running [OpenFOAM](https://www.openfoam.com/) CFD
simulations without touching a terminal: create a case, upload the
geometry, configure physics and boundary conditions, generate the mesh,
run the simulation and inspect the results in the browser.

The project targets a **local or self-hosted, single-user** deployment.
Its security model and limits are described in [Security](#security).

## Table of contents

1. [Features](#features)
2. [Architecture at a glance](#architecture-at-a-glance)
3. [Requirements](#requirements)
4. [Installation](#installation)
5. [Configuration](#configuration)
6. [Usage](#usage)
7. [Meshing guide](#meshing-guide)
8. [Testing](#testing)
9. [Security](#security)
10. [Troubleshooting](#troubleshooting)
11. [Project structure](#project-structure)
12. [Documentation](#documentation)

## Features

- **Cases**: create, clone, delete; metadata, run history, search and
  pagination.
- **Geometry**: STL/OBJ/VTK/VTP upload, in-browser 3D preview and
  watertightness analysis. The STL file name determines the
  `snappyHexMesh` patch name.
- **Physics**: steady/transient, incompressible/compressible, isothermal
  or heat transfer. The solver is derived from these choices and shown
  in the physics panel. Compressible and heat-transfer solvers use air
  with a perfect-gas model (other fluids are rejected explicitly).
- **Boundary conditions**: per-patch U, p, T, k/omega/epsilon/nuTilda
  with presets. Validated in the browser and, authoritatively, on the
  server: every boundary must name an existing patch and every mesh
  patch must have a boundary condition.
- **Pressure**: in incompressible cases `p` is the kinematic pressure
  (p/ρ, m²/s²); in compressible ones (`rho*`, `buoyant*`) the UI asks for
  a gauge pressure in pascal and the generator writes the absolute
  pressure (`value + 101325`, so 0 = 1 atm) in both `0/p` and `0/p_rgh`.
  The two places where a value is entered (Physics → reference pressure,
  boundary-condition dialog) show the absolute pressure that will end up
  in the dictionary.
- **Aerodynamic estimates**: Reynolds number, flow regime and the first
  cell height for y+ = 1/30 (flat-plate correlation) in the physics step,
  with **editable** velocity, reference length and viscosity and the
  assumptions spelled out. In the laminar regime the y+ estimate is not
  shown: the turbulent correlation does not apply there. Informative
  only: they do not touch the configuration.
- **Meshing**: `blockMesh`, `snappyHexMesh` and `cfMesh` (cartesianMesh
  from `system/meshDict`), distance-based and box-based refinement,
  boundary layers, editable `locationInMesh`, `checkMesh` quality gates
  (zero cells, inverted cells, excessive skewness/non-orthogonality
  block the run with a reason).
  Note: `cartesianMesh` meshes the volume bounded by the surface, so
  external aerodynamics needs a domain STL (a container with the object
  cavity), not the bare object.
- **Solvers**: `simpleFoam`, `pimpleFoam`, `pisoFoam`, `icoFoam`,
  `rhoSimpleFoam`, `rhoPimpleFoam`, `buoyantSimpleFoam`,
  `buoyantPimpleFoam`; serial or `mpirun`. Multiphase solvers are not
  supported.
- **Turbulence**: k-ω SST, k-ε (and variants), Spalart-Allmaras. The
  generator writes the fields each model actually needs (`k`/`omega`,
  `k`/`epsilon`, `nuTilda`) plus `nut`.
- **Monitoring**: logs, residuals, current step, cancellation that kills
  the whole process group, mesh and simulation reports.
- **Results**: server-side 3D viewer (trame + PyVista), case ZIP
  download, OpenFOAM file editor.

## Architecture at a glance

Four Docker services and a shared data volume, no reverse proxy:

| Service | Role | Port |
|---|---|---|
| `api` | FastAPI; serves the compiled React frontend too | 8000 |
| `worker` | Celery; runs `blockMesh`, `snappyHexMesh`, solvers, `foamToVTK` inside the OpenFOAM image | – |
| `viz` | trame + PyVista results viewer, read-only | `VIZ_PORT` (default 8081) |
| `redis` | Celery broker/backend and job cancellation flag | – |

The API writes the OpenFOAM dictionaries; the worker executes them. See
[ARCHITECTURE.md](ARCHITECTURE.md) for the case lifecycle and design
rationale.

## Requirements

| Component | Notes |
|---|---|
| Docker + Compose plugin | `docker compose version` |
| Node.js 20 LTS + npm | needed on the host to build the frontend |
| RAM / CPU | worker is capped at 16 GB / 8 CPUs in `docker-compose.yml`; adjust to your machine |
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

`setup.sh`:

1. validates Docker, Compose and Node;
2. generates a random `REDIS_PASSWORD` if needed;
3. runs `npm ci && npm run build` **with `VITE_API_KEY` taken from
   `.env`**;
4. builds the images and starts the services;
5. waits for `/api/health` (when `curl` is available).

Verify:

```bash
docker compose ps
curl http://localhost:8000/api/health
```

Open <http://localhost:8000>; the viewer is embedded in the Results page
and also reachable on `VIZ_PORT`.

> Build the frontend **before** starting the containers, as `setup.sh`
> does. If `frontend/dist` does not exist, Docker creates it as `root`
> and the next `npm run build` fails with `EACCES`.

## Configuration

All variables live in `.env`. In Docker, `REDIS_URL` is derived from
`REDIS_PASSWORD` by `docker-compose.yml`; do not duplicate it.

| Variable | Description | Default |
|---|---|---|
| **`REDIS_PASSWORD`** | Redis password. Alphanumeric only (it ends up in a URL). Auto-generated by `setup.sh` if left at the example value. | `cambia-questa-password` |
| `DATA_ROOT` | Data volume inside the containers; cases are in `$DATA_ROOT/cases`. | `/data` |
| `OPENFOAM_BASHRC` | OpenFOAM environment script in the worker; the worker also searches `/usr/lib/openfoam` and `/opt`. | `/opt/openfoam2406/etc/bashrc` |
| `DEFAULT_PROCESSORS` | Default MPI process count for new cases. | `4` |
| `MAX_UPLOAD_MB` | Maximum upload size per file. | `2048` |
| `MAX_CASES` | Maximum number of retained cases. | `100` |
| `JOB_TIMEOUT_SECONDS` | Timeout for a single mesh/solver step. | `86400` (24 h) |
| `ENABLE_TERMINAL` | Enables `/api/terminal/exec` with an allowlisted command set. | `false` |
| `CORS_ORIGINS` | Comma-separated allowed origins; credentials are enabled only when `*` is not used. | `*` |
| `ALLOWED_GEOMETRY_EXTENSIONS` | Extensions accepted in `constant/triSurface`. `snappyHexMesh` only uses STL. | `.stl,.obj,.vtk,.vtp` |
| **`API_KEY`** | Required on all `/api` endpoints via the `X-API-Key` header. Empty = no auth (local development). | *(empty)* |
| `VIZ_PORT` | Host port published for the 3D viewer. | `8081` |
| `VITE_VIZ_URL` | Build-time override for the viewer URL (protocol/host/port), e.g. behind a reverse proxy. | *(same host, port 8081)* |

`VITE_API_KEY` is not written by hand: `setup.sh` and `make frontend`
read `API_KEY` from `.env` and pass it to Vite at build time. After
changing `API_KEY`, rebuild the frontend (`make frontend`) and recreate
the API container (`docker compose up -d`).

## Usage

1. **Create a case** (name, optional solver). A valid default
   configuration with `inlet`/`outlet`/`walls` is created immediately.
2. **Upload the geometry** and press **Use** next to the STL file. The
   patch for `snappyHexMesh` is named after the file without extension,
   and its wall boundary condition is added automatically.
3. **Configure physics and boundary conditions.** Saving regenerates all
   OpenFOAM dictionaries. The server rejects configurations with unknown
   or missing patches, an inverted domain, zero cells or an invalid
   `locationInMesh`.
4. **Generate the mesh.** `locationInMesh` defaults to a domain corner;
   move it if your geometry occupies that corner, then check the quality
   report.
5. **Run the simulation** and follow logs/residuals; cancel if needed.
6. **Inspect the results** in the 3D viewer and download the case ZIP.

## Meshing guide

Most meshing failures come from the input geometry, not from the code.

**Geometry (STL)**
- Must be watertight with consistent outward normals (use the
  watertightness panel before meshing).
- Units are **metres**. An STL modelled in millimetres is read 1000×
  too large.
- The file name without extension becomes the `snappyHexMesh` patch
  name: `car.stl` → patch `car`.

**Domain (`blockMesh`)**
- `domain_min`/`domain_max` must contain the geometry with a margin
  (several characteristic lengths upstream, more downstream for
  external flows).
- Cell size is `(domain_max − domain_min) / cells`. Each refinement
  level halves the local cell size.

**`locationInMesh`**
- Must be a point **in the fluid**: inside the domain, outside the
  solid, not on a face. The UI default is a domain corner because
  `(0,0,0)` usually falls inside the geometry and produces a zero-cell
  mesh.
- The validator rejects a point outside the domain immediately; points
  inside the solid are detected by mesh validation after meshing.

**Quality gates after meshing**

| Condition | Outcome |
|---|---|
| 0 cells or 0 points | **invalid**: simulation does not start |
| inverted cells (negative volume) | **invalid** |
| skewness > 0.85 | warning |
| skewness > 0.95 | **invalid** |
| non-orthogonality > 65° | warning |
| non-orthogonality > 85° | **invalid** |

Logs are written to the case folder as `log.blockMesh`,
`log.snappyHexMesh`, `log.checkMesh`, `log.<solver>` and shown in the UI.

## Testing

```bash
# Backend: no external services; OpenFOAM integration tests are skipped
cd backend && pip install -r requirements-dev.txt && pytest tests -q

# Worker: pure/control-flow functions, no OpenFOAM or Redis required
cd worker && pip install -r requirements-dev.txt && pytest tests -q

# Frontend: config mapping and hydration, then lint and production build
cd frontend && npm ci && npm test && npm run lint && npm run build

# Integration with real OpenFOAM (local, needs OpenFOAM installed and
# either OPENFOAM_BASHRC set or OpenFOAM commands on PATH)
cd backend && OPENFOAM_BASHRC=/path/to/etc/bashrc pytest tests/integration -v
```

CI (`.github/workflows/ci.yml`) runs four jobs on every push and pull
request: backend tests, worker tests, frontend lint + unit tests +
typecheck/build, and `openfoam-integration`. The last one installs
OpenFOAM v2406 with
[`gerlero/setup-openfoam`](https://github.com/gerlero/setup-openfoam) —
the same ESI release as the worker image — generates real cases and runs
`blockMesh`, `snappyHexMesh` and `checkMesh` on them, plus every
supported solver family (`simpleFoam` with all turbulence models,
`pimpleFoam`, `pisoFoam`, `icoFoam`, `buoyantSimpleFoam`,
`rhoSimpleFoam`, `rhoPimpleFoam`). It also runs weekly on a schedule and
on demand (`workflow_dispatch`), so a dictionary regression cannot go
unnoticed.

## Security

- **Sessions** (recommended): setting `AUTH_PASSWORD` (or
  `AUTH_PASSWORD_HASH`) enables the login page and requires a session for
  every `/api` endpoint. The password is never stored in clear (scrypt),
  the session is a random token in Redis and the cookie is `HttpOnly` +
  `SameSite=Lax`, so logout actually revokes it. Login is rate-limited
  (10 attempts / 5 minutes per IP).
- `API_KEY` remains valid as an alternative for scripts and CI, but it is
  injected into the frontend bundle at build time, so anyone who can load
  the page can read it. With sessions enabled you no longer need to ship
  it to the browser.
- `SESSION_COOKIE_SECURE=true` must be set when the app is served over
  HTTPS (over http the browser will not send the cookie).
- Uploads: size limit, extension allowlist for `constant/triSurface`,
  path traversal blocked.
- Generated dictionaries: solver, patch names, patch types and boundary
  types are validated against allowlists before reaching OpenFOAM.
- The optional terminal endpoint is disabled by default and only runs
  fixed argv lists.
- Jobs have a timeout and are cancelled by killing the whole process
  group; cancelling does not kill the Celery worker itself.
- API errors are logged server-side; clients receive a generic message
  plus validation details, never filesystem paths.

Known limitation: one trame viewer process is shared by all browser tabs
(see [ARCHITECTURE.md](ARCHITECTURE.md)).

## Troubleshooting

Always start from the failing step's log: `docker compose logs worker`,
or the `log.*` file in the case folder.

### Setup

| Symptom | Cause | Fix |
|---|---|---|
| `EACCES: permission denied, mkdir '…/frontend/dist/assets'` | `frontend/dist` created by `root` | `sudo rm -rf frontend/dist`, rerun `bash scripts/setup.sh` |
| `foamlib requires a different Python` | Python < 3.12 in the backend image | use the provided `backend/Dockerfile` (Python 3.12) |
| `OpenFOAM non utilizzabile via …` during worker build | wrong `OPENFOAM_BASHRC` or failed download | check network; rebuild with `docker compose build worker` |
| Every job fails with `Authentication required` | Redis password mismatch | `docker compose down && docker compose up -d`; password must be alphanumeric |
| UI gets `401` after setting `API_KEY` | frontend built without the key | `make frontend && docker compose up -d` |
| Blank page / 404 | frontend not built | `make frontend && docker compose up -d` |

### Meshing

| Message | Cause | Fix |
|---|---|---|
| `Mesh has zero cells — the geometry does not intersect the domain` | `locationInMesh` inside the solid, domain too small, wrong STL units | move the point into the fluid, widen the domain, check units |
| `Missing boundary conditions for mesh patches: …` | a mesh patch has no boundary condition | add one (the STL patch is added automatically when you select the file) |
| `Boundary condition '…' does not match any mesh patch` | typo or stale patch name | use exactly the names listed in the error |
| `Nessun file STL selezionato` / `File STL … non trovato` | no geometry selected/uploaded | upload it and press **Use** |
| `location_in_mesh (…) e' fuori dal dominio` | point outside the domain | pick a point inside the box and outside the solid |
| `system/blockMeshDict mancante` | configuration never saved | save the case configuration again |
| `Case … is locked by another process` | another mesh job on the same case | wait or cancel it |
| `Extreme mesh skewness` / `Extreme mesh non-orthogonality` | bad geometry or insufficient refinement | repair the STL or refine locally |

### Simulation

| Message | Cause | Fix |
|---|---|---|
| `Configurazione non valida: physics.solver: …` | hand-edited `config.json` with a non-allowlisted solver | fix or regenerate the configuration |
| `Cannot find patchField entry for …` | boundary condition set does not cover a mesh patch | add the missing boundary condition |
| `cannot find file "0/U"` | initial fields missing (old case) | save the configuration again |
| Run stuck after cancel | worker cannot reach Redis | check `docker compose ps`; the worker kills the process group on its next check |
| Viewer shows an old case | shared viewer state | reload or `docker compose restart viz` |

## Project structure

```
backend/    FastAPI app, Pydantic models, dictionaries generation
            (templates_generator.py, foam_templates/), tests
worker/     Celery tasks, OpenFOAM execution, mesh validation/preview
viz/        trame/PyVista viewer
frontend/   React/TypeScript app, Vitest tests, ESLint config
scripts/    setup.sh, backup.sh, cleanup.sh
docs/       documentation (it/ and en/)
AUDIT.md    technical audit and remaining limitations
```

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — services, case lifecycle, design.
- [`ROADMAP.md`](../../ROADMAP.md) — historical engineering log and
  planned work (Italian).
- [`MESHING_FIXES.md`](../../MESHING_FIXES.md) — meshing bug analyses
  (English).
- [`AUDIT.md`](../../AUDIT.md) — audit findings, fixes and verification
  status.
