# OpenFOAM Web UI — User manual

<img src="../images/logo.svg" alt="OpenFOAM Web UI logo" width="140" height="79" />

> 🇮🇹 [Versione italiana](../it/README.md) · [Tutorial](TUTORIAL.md) · [Architecture](ARCHITECTURE.md) · [API](API.md) · [Deploy](DEPLOY.md) · [Changelog](../../CHANGELOG.md)

OpenFOAM Web UI is a self-hosted web application for setting up, running and
inspecting [OpenFOAM](https://www.openfoam.com/) simulations from a browser.
It covers external aerodynamics and heat transfer: steady and transient,
incompressible and compressible, isothermal and buoyant cases, up to LES/DES,
plus two-phase flow with `interFoam` (**Two-phase flow** in Physics). Backend
and worker use **OpenFOAM ESI v2406**.

![Dashboard](../images/en/01-dashboard.png)

## Table of contents

1. [Features](#features)
2. [Requirements](#requirements)
3. [Installation](#installation)
4. [Configuration](#configuration)
5. [The workspace](#the-workspace)
6. [Step-by-step reference](#step-by-step-reference)
7. [Settings and users](#settings-and-users)
8. [Results viewer](#results-viewer)
9. [GPU acceleration (experimental)](#gpu-acceleration-experimental)
10. [Real-machine verification](#real-machine-verification)
11. [Troubleshooting](#troubleshooting)
12. [Tests and CI](#tests-and-ci)
13. [Security](#security)
14. [Project layout](#project-layout)
15. [Known limits](#known-limits)

## Features

| Area | What it provides |
|---|---|
| Workspace | Three panels: step tree with status icons, persistent 3D viewport, resizable properties panel. **Previous/Next** navigation across the 7 steps (Geometry → Mesh → Physics → Boundary conditions → Simulation → Results → Files), with a "Step N of 7" indicator. Per-project state is saved on the server (`ui_state.json`) with debounce and restored on reload; loading 404s (new project) and real errors are distinct, with **Retry**. |
| Geometry | Drag-and-drop upload, 3D preview, statistics, **analysis** (watertightness, frontal area, unit check), **repair**, **scale** and **transform** (rotation around the centre, translation in metres, original kept in `constant/triSurface/.original/`), Reynolds number, suggested turbulence model, first-cell height for y⁺ = 1 and 30, suggested domain/cells and a safe **`locationInMesh`**. Named patch selections and refinement regions created by picking faces in the viewport. Accepted formats come from `/api/meta` (`ALLOWED_GEOMETRY_EXTENSIONS`, default `.stl,.obj,.vtk,.vtp`); preview, repair and full analysis are STL-only. |
| Mesh | `blockMesh` (box, cylinder, duct with circular inlet), `snappyHexMesh` (surface/volume, distance, box and boundary-layer refinement) and `cfMesh` (`cartesianMesh`, internal or external domain). **2D** and **wedge** options only with `blockMesh`. `checkMesh` parsing; degenerate meshes are reported as invalid with the reason. The progress bar, live log tail and "worker offline" warning stay on the Mesh step across step changes and reloads. cfMesh is included in the OpenFOAM ESI v2406 package (`openfoam2406-default`); `worker/Dockerfile` checks `cartesianMesh -help` at build time and the `cfmesh-runtime` CI job runs `cartesianMesh` + `checkMesh` on a demo STL inside the final worker image; cfMesh is verified at runtime, not only at build. |
| Physics | Steady/transient, incompressible/compressible, isothermal/heat transfer, **two-phase flow** (`interFoam`, with `rho2`, `nu2`, surface tension and initial fraction), laminar, k-ω SST, k-ε, Spalart–Allmaras, LES (`WALE`, `Smagorinsky`) and DES (`kOmegaSSTDES`, `SpalartAllmarasDES`), material library, gravity. The recommended solver follows from the choices. |
| Boundary conditions | Per-patch editor validated against the patches that really exist (HTTP 422 with the list of available patches). Offered types: `velocityInlet`, `pressureInlet`, `pressureOutlet`, `flowRateInlet`, `wall`, `movingWall`, `noSlipWall`, `slipWall`, `symmetry`, `empty` (2D), `wedge`. `cyclic` is not offered because it needs `neighbourPatch`. **Case patches** chips highlight the patch faces in the viewport on hover; a click opens the prefilled dialog. |
| Solver | Nine whitelisted solvers (`simpleFoam`, `pimpleFoam`, `interFoam`, `pisoFoam`, `icoFoam`, `rhoSimpleFoam`, `rhoPimpleFoam`, `buoyantSimpleFoam`, `buoyantPimpleFoam`), serial or MPI (`decomposePar`/`reconstructPar`), cooperative process-group cancel, timeout, per-case lock. |
| Monitoring | Live logs and *initial* residuals over WebSocket (20 s heartbeat, reconnect with backoff, polling fallback), run history with persisted status. The dashboard also shows machine **resources**: CPU per core and physical package, RAM, GPU (utilisation, VRAM, temperature, power) and `DATA_ROOT` disk (`GET /api/meta/resources`). |
| Results | Slice plane, clip, streamlines and iso-surfaces computed server-side, colormaps, time slider, PNG screenshot, CSV export, automatic dashboard thumbnails. **Forces and coefficients** panel with Cd/Cl/Cm, centre of pressure and balance; **run comparison**; **PDF report**. |
| Files | File browser with filter and paging, text editor for any dictionary, case ZIP download (excluding `VTK/`, `processor*/` and thumbnails), CSV export of forces and residuals. |
| Projects | Dashboard with a starter project, recent and favourite projects, running jobs, quick actions, system status and resource monitor; debounced search; grid/list view; project templates that preset solver, boundary conditions, mesh and initial run parameters; clone, rename and delete. |
| Access and language | Local accounts with `admin`/`user` roles, case sharing (user directory available to owners), login with `ofweb_session` HttpOnly cookie (Redis sessions, in-memory fallback), scrypt hashing, login throttling with backoff, logout, session revocation. UI and documentation in **Italian and English**; structured errors `{detail, message, code, params}` with every emitted code translated by the frontend. |
| Services | `./scripts/webui.sh start\|stop\|restart\|status\|logs` and **Restart WebUI** / **Stop WebUI** buttons in Settings (administrators only, `WEBUI_CONTROL_ENABLED`), with a confirmation dialog before stopping. |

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
the stack with `--remove-orphans`. Open <http://localhost:8000>; if you set
`AUTH_PASSWORD`, sign in as `AUTH_USERNAME` (default `admin`). Create other
users in **Settings → Users** (administrators only).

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
(`WEBUI_CONTROL_ENABLED=true` by default, set `false` to disable). See
[Deploy](DEPLOY.md) for details and the risks of the Docker socket.

### Windows (WSL2)

1. Install **Docker Desktop** and enable *Use the WSL 2 based engine* and the
   integration with your Ubuntu distribution.
2. Clone the repository **inside the Linux filesystem** (`~/openfoam-webui`),
   not in `/mnt/c`: bind mounts on `/mnt/c` are slow and break file watching.
3. Run the Linux commands.

### Upgrade

```bash
git pull
docker compose up -d --build --remove-orphans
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
| `WEBUI_CONTROL_ENABLED` | `true` | Mounts the Docker socket in the API for the Restart/Stop buttons in Settings; `false` disables the control. |
| `OPENFOAM_BASHRC` | `/opt/openfoam2406/etc/bashrc` | OpenFOAM environment for worker and integration tests (not used by the API). |

## The workspace

![Workspace diagram](../images/diagrams/workspace.svg)

* **Top bar (1)** — logo, app name, current project, compact resource status
  (CPU/RAM), search with `Ctrl+K`, light/dark theme, IT/EN language selector,
  help, Settings and logout.
* **Project bar (2)** — back to **Projects**, project name (click to rename),
  share, solver chip.
* **Step tree (3)** — Geometry → Mesh → Physics → Boundary conditions →
  Simulation → Results → Files. Icons: done, attention (invalid mesh, failed
  run), spinner for running jobs, to do. The Files step has no status icon.
* **3D viewport (4)** — always visible: STL with domain and seed, generated
  mesh or results. Toolbar: wireframe, domain/seed overlay, reset view, PNG
  screenshot. The XYZ gizmo labels both `+` and `−`: clicking a label aligns
  the camera. Axes sit in the bottom-right corner.
* **Properties panel (5)** — form for the current step, resizable (drag the
  edge), with **Previous** / **Next** and "Step N of 7".

**Workflow**

```mermaid
flowchart LR
  G["1 Geometry<br/>upload · analysis · suggestions"] --> M["2 Mesh<br/>blockMesh · snappyHexMesh · cfMesh"]
  M --> P["3 Physics<br/>solver · turbulence · material"]
  P --> B["4 Boundary conditions<br/>mesh patches"]
  B --> S["5 Simulation<br/>Celery job + OpenFOAM"]
  S --> R["6 Results<br/>fields · forces · report"]
  R --> F["7 Files<br/>dictionaries · logs · ZIP"]
```

**Number fields** — every numeric field accepts at most 3 decimals (comma or
dot, e.g. `2,435`). Rotation/translation fields and the scale factor reset
after a successful transform. Suggested domain bounds are integers (min
rounded down, max rounded up) so the box always contains the geometry.

**Project state** — `ui_state.json` on the server holds the wizard state;
`config.json` is the validated configuration for OpenFOAM; `case.json` remains
the source of truth for metadata and run history. More details in
[Architecture](ARCHITECTURE.md).

## Step-by-step reference

### 1. Geometry

Upload a geometry file (drag & drop). Supported formats come from
`ALLOWED_GEOMETRY_EXTENSIONS` (default `.stl,.obj,.vtk,.vtp`) and are shown in
the upload area. Preview, rename, full analysis, repair, scale and transform
work on **STL files only**: upload a closed STL in metres, centred near the
origin, with flow along +X.

![Geometry](../images/en/03-geometria.png)

**Analysis and suggestions:**

1. Enter the **flow velocity along +X** (e.g. 10 m/s) and press **Analyze**.
2. Read the results: **No issues found in the geometry**, or the warnings
   (open surface, inverted normals, units possibly in millimetres),
   **Length (X)**, **Frontal area**, **Watertight surface**, **Reynolds**,
   **Regime**, suggested **Model**, **First cell y⁺=1 / 30** and **Domain
   blockage**.
3. **Repair** closes small holes, realigns normals and removes degenerate
   faces; the original stays in `constant/triSurface/.original/`.
4. **Apply suggestions to mesh and physics** fills domain, cells, surface
   refinement, first-layer thickness, turbulence model and seed point.
5. **Scale geometry** (factor, e.g. 0.001 for mm → m) and **Rotate and move
   geometry** (rotation in degrees around the centre, translation in metres)
   keep the original in `.original/`.
6. **Named selections and refinements**: picking faces in the viewport creates
   named patch selections, probes ("Use as probes") and refinement regions for
   the mesher; they stay in the project state.

**How to read the numbers:** **Reynolds** (`U·L/ν`, with `L` = extent along X
and `ν` of the material) tells the regime; below ~5·10³ the tool suggests
laminar, above k-ω SST. The **first cell** uses a flat-plate skin-friction
estimate (`Cf = 0.026·Re^(-1/7)`): use y⁺≈1 when you resolve the boundary
layer (k-ω SST with layers), y⁺≈30 with wall functions. **Domain blockage** is
frontal area divided by the domain cross-section: above 5 % walls distort
forces.

### 2. Mesh

Choose the mesher and tune the parameters. The viewport shows the domain and
the seed point (`locationInMesh`).

![Mesh](../images/en/04-mesh.png)

* **blockMesh** — uniform structured box, no STL required. Domain shapes:
  box, cylinder (X axis) and duct with circular inlet (5-block O-grid in 3D).
* **snappyHexMesh** — castellated + snap (+ layers) around the STL. The seed
  point must be inside the fluid and outside the solid.
* **cfMesh** — `cartesianMesh` from the STL, internal or external domain,
  maximum and minimum cell size. The binary ships with the OpenFOAM ESI v2406
  package (`openfoam2406-default`); `worker/Dockerfile` checks `cartesianMesh
  -help` at build time and the `cfmesh-runtime` CI job runs `cartesianMesh` +
  `checkMesh` on a demo STL inside the final image.
* **2D / wedge** — `blockMesh` only: `front`/`back` patches as `empty`, or a
  5° axisymmetric sector around the x axis with `wedge` patches.
* **Domain** — organised by axis (X, Y, Z) with **Min** and **Max** side by
  side (plus Z thickness for 2D/wedge cases). Cylinder and duct shapes are
  available only with a box domain.
* **Refinement** — surface and volume refinement level, boundary layers
  (count, first-cell thickness, growth ratio), graduated distances and
  refinement regions/boxes. The fields shown depend on the selected mesher.
* **Generate Mesh** runs `blockMesh`/`snappyHexMesh`/`cartesianMesh`,
  `checkMesh` and `foamToVTK`. An empty mesh or inverted cells show a red box
  with the reason instead of a crash. **Mesh quality** reports cells,
  non-orthogonality, skewness and aspect ratio.

The progress bar stays on the Mesh step even after switching step or reloading;
it shows the live log tail and warns if the worker is offline.

### 3. Physics

Choose analysis type, compressibility, two-phase flow, heat transfer,
turbulence model and material. The recommended solver follows from the
choices: `simpleFoam` (steady incompressible), `pimpleFoam` (transient
incompressible), `rhoSimpleFoam`/`rhoPimpleFoam` (compressible),
`buoyantSimpleFoam`/`buoyantPimpleFoam` (heat transfer), `pisoFoam`/`icoFoam`
for simple transient cases, `interFoam` with **Two-phase flow**. The `buoyant`
solvers accept Air only in this version.

![Physics](../images/en/05-fisica.png)

With **Multiphase (interFoam)** the second-phase parameters appear (`rho2`,
`nu2`, `surface_tension`, `initial_alpha`): the backend generates
`alpha.water`, two-phase `transportProperties` and `setFieldsDict`.

### 4. Boundary conditions

Patches come from the mesh (or the generated dictionaries): typically `inlet`,
`outlet`, `walls` and the body named after the STL. A non-existent patch is
rejected with the list of valid patches. The editor offers the supported
types; `cyclic` is not among them because it needs `neighbourPatch`, which
this UI does not configure: use another type or prepare the case by hand.

![Boundary conditions](../images/en/06-condizioni-contorno.png)

The **Case patches** chips list every patch of the case: hovering a chip or a
table row highlights the matching faces in the viewport (inlet = x-min, outlet
= x-max, walls = lateral faces), and clicking a chip opens the dialog prefilled
with that patch and sensible defaults. **Add BC** creates a new condition and
presets can be applied from the dialog.

### 5. Simulation

Check **Inlet velocity (m/s)**, **Iterations**, **Write every (iter.)**,
**Time step Δt** and *Start from scratch*, then press **Start**.

![Simulation](../images/en/07-simulazione.png)

The chart shows **initial** residuals per field; **Cancel** stops the whole
process group; while a job runs the case is locked (**409**). The run history
table lets you reopen a run, compare two runs and download the PDF report. In
the **Forces and coefficients** panel the reference values (velocity, area,
density, chord, axes) start from the case and the STL geometry (fallback 1 m²,
1.225 kg/m³, 1 m when geometry is unavailable) and can be edited.

![Initial residuals](../images/en/07b-simulazione-residui.png)

### 6. Results

See [Results viewer](#results-viewer).

![Results](../images/en/08-risultati.png)

### 7. Files

**Files** lists everything the generator wrote (`system/controlDict`,
`fvSchemes`, `fvSolution`, `snappyHexMeshDict`, ...), with filter and paging.
You can edit and save a file; saving the configuration again from Mesh/Physics
regenerates the dictionaries and overwrites manual edits. Uploads are blocked
while a job runs; `ui_state.json` is exempt because OpenFOAM never reads it.
**Download all (ZIP)** exports the case without `VTK/`, `processor*/` and
thumbnails.

![Files](../images/en/09-file.png)

## Settings and users

**Settings** holds the theme (light/dark), language (Italian/English), system
status (application, Redis, authentication, session store, worker, disk),
**WebUI service control** (Restart/Stop, administrators only) and **Users**
management (administrators only: create, change password/role, disable,
delete).

![Settings](../images/en/10-impostazioni.png)

## Results viewer

* Scalar/vector fields from the VTK volume converted by the server; the browser
  colours them with adjustable colormap and range (instant). Derived fields
  include `p_total` (`p + 0.5·rho·|U|²`), `vorticity` and `wall_heat_flux`
  when the solver exports `wallHeatFlux`.
* Domain surface, slice plane (0–1 along x/y/z), clip, streamlines (2–30
  seeds), iso-surface of a field at a chosen value.
* Time slider, manual range to compare runs, PNG screenshot, CSV export of
  **forces** and **residuals**.
* **Forces and coefficients**: Cd, Cl, Cm over time, centre of pressure and
  balance; reference values (velocity, area, density, chord, axes) can be
  edited in the panel. Initial values come from the case and the STL geometry;
  when geometry is missing the fallback is area 1 m², density 1.225 kg/m³,
  chord 1 m. Always check the values before reading the numbers.
* **Run comparison**: two archived runs side by side with residuals and forces.
* **PDF report** of the case (mesh, boundary conditions, residuals, Cd/Cl/Cm).
* Dashboard thumbnails are generated by the worker under `xvfb-run`.

## GPU acceleration (experimental)

`docker-compose.gpu.yml` uses `worker/Dockerfile.gpu`
(`nvidia/cuda:13.5.0-devel-ubuntu22.04`) with [OGL](https://github.com/hpsim/OGL).
This path is experimental: its base is not aligned with the main worker image,
cfMesh is not included and timings have not been measured on real GPU hardware.
`scripts/gpu_benchmark.py` compares the `none`/`omp`/`cuda` executors through
the API on a machine with a GPU. In Simulation, pick the accelerator under
**Linear solver accelerator (OGL / Ginkgo)**.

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
| Restart/Stop buttons do not work | `WEBUI_CONTROL_ENABLED=false` or Docker socket not mounted: use `./scripts/webui.sh`. |

### Meshing

| Symptom | Cause and fix |
|---|---|
| 0-cell mesh | `locationInMesh` inside the solid, or domain not intersecting the STL: apply the Geometry suggestions. |
| Job failed with `cartesianMesh: command not found` | Old worker image: rebuild with `docker compose build --no-cache worker`. |
| Job failed with `rc=-11` and empty log | SIGSEGV: check `ldd $(which blockMesh)` with the OpenFOAM environment loaded and that the wrapper does not pass arguments to `source` of bashrc. If it persists, try `sudo sysctl -w vm.mmap_rnd_bits=28` or `setarch $(uname -m) -R <command>`. |
| Upload rejected with `geometry.extension` | Extension outside `ALLOWED_GEOMETRY_EXTENSIONS` (default `.stl,.obj,.vtk,.vtp`). |
| 507 `storage.quota_exceeded` | Raise `MAX_CASE_STORAGE_MB`/`MAX_TOTAL_STORAGE_MB` or delete files/old cases. |
| 2D/Wedge not available | They are offered only with `blockMesh`: snappyHexMesh and cfMesh do not generate the `front`/`back` patches. |

### Simulation and results

| Symptom | Cause and fix |
|---|---|
| Divergence in the first iterations | Reduce non-orthogonality, check inlet values, start with first-order schemes. |
| Nothing in Results | The run failed before `foamToVTK`; read the log in Simulation or download the whole log. |
| No force samples | The `forces` function object is missing or did not run: check Physics/Simulation. |
| Unexpected force coefficients | Area, density and chord in the Forces panel come from the case and the geometry (fallback 1, 1.225 and 1 when absent): correct the references in the panel. |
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
`file_locking`), `backend` (pytest), `worker` (pytest under `xvfb-run` with
coverage on every worker module), `frontend` (Node 22 and 24: typecheck, eslint,
vitest, coverage, build), `e2e` (Playwright + axe with a real Redis service and
a login/session/WebSocket check via `scripts/check_auth_ws.py`),
`openfoam-integration` (OpenFOAM ESI 2406 on Ubuntu; tests must pass with no
skips and failure logs are published as an annotation), `docker` (compose
build), `cfmesh-runtime` (`cartesianMesh` + `checkMesh` inside the worker image)
and the weekly dependency audit. Docker images install from
`requirements.lock` (direct pins, shared versions aligned between backend and
worker). Integration tests use `OPENFOAM_BASHRC`: without it they are skipped;
in CI a skip is treated as an error.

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
* Service control needs the Docker socket inside the API (root-equivalent on
  the host): keep it enabled only if you need it; see [Deploy](DEPLOY.md).
* Details and threat model: [SECURITY.md](../../SECURITY.md) and
  [DEPLOY.md](DEPLOY.md).

## Project layout

```
backend/   FastAPI API
  app/     main, config, models, constants, errors, security, users, sessions,
           db (SQLite), resources, logging_config, job_progress, residuals,
           foam_templates/, stl_geometry, results_service, case_series,
           report_pdf
  app/routers/      auth, users, cases, files, geometry, results, terminal,
                    validation, meta, system, jobs/ (state, locks, reconcile,
                    runs, logs, export, ws)
  tests/   pytest (including test_docs and integration)
worker/    Celery worker
  tasks.py, run_pipeline.py, mesh_pipeline.py, postprocessing.py, terminal.py,
  case_lock.py, file_locking.py, fsutil.py, mesh_export.py, mesh_validation.py,
  thumbnails.py, constants.py, tests/
frontend/  React + Vite + TypeScript + three.js
  src/api, features, components, stores, hooks, lib, i18n, types, __tests__
  e2e/     Playwright (smoke, a11y)
scripts/   setup.sh, webui.sh, backup.sh, cleanup.sh, real_machine_check.py,
           demo_data.py, gpu_benchmark.py, check_auth_ws.py
docs/      it/, en/, images/ (it/, en/, diagrams/), archive/
```

## Known limits

* **Geometry**: the backend accepts `.stl,.obj,.vtk,.vtp`; preview, repair,
  transform and full analysis work on STL only. The formats shown by the UI
  come from `ALLOWED_GEOMETRY_EXTENSIONS`.
* **`cyclic` condition**: not offered by the editor because it needs the
  paired patch (`neighbourPatch`); the mapping rejects it with an explanatory
  message.
* **2D and wedge**: available only with `blockMesh`. `snappyHexMesh` and
  `cfMesh` do not generate the `front`/`back` patches.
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
* **Forces**: initial references come from the case and the STL geometry; when
  geometry is missing they stay 1 m² / 1 m / 1.225 kg/m³. Always check the
  values before reading Cd/Cl/Cm.
* **Accounts**: managed in Settings → Users (admins only). SSO/LDAP and
  per-file permissions are not supported; sharing uses the active-user directory
  (`GET /api/users/directory`).
* **Project templates**: preset solver, boundary conditions, mesh and initial
  run parameters; review them before generating.
* **Errors and language**: UI and documentation are bilingual IT/EN; backend
  `detail` messages are in Italian and the frontend translates the `code` for
  every emitted code (parity test in `backend/tests/test_error_codes.py`).
* **Real verification**: Docker, OpenFOAM, cfMesh, GPU and a browser are not
  available in the development VM; real checks are Phase G of the 15th cycle
  (`ROADMAP.md` and archive).
