# OpenFOAM Web UI — User manual

> 🇮🇹 [Versione italiana](../it/README.md) · [Tutorial](TUTORIAL.md) · [Architecture](ARCHITECTURE.md) · [API](API.md)

OpenFOAM Web UI is a self-hosted web application that lets you set up, run and
inspect [OpenFOAM](https://www.openfoam.com/) simulations from a browser. It
targets external aerodynamics and heat-transfer cases (steady and transient,
incompressible and compressible, isothermal and buoyant).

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
9. [Troubleshooting](#troubleshooting)
10. [Testing](#testing)
11. [Security](#security)
12. [Project structure](#project-structure)
13. [Known limitations](#known-limitations)

## Features

| Area | What you get |
|---|---|
| Workspace | Three panels: step tree with status icons, persistent 3D viewport, resizable properties panel. State is saved per project (`ui_state.json`) and restored on reload. |
| Geometry | STL upload, preview, statistics, **analysis** (watertightness, frontal area, units check), **repair**, Reynolds number, turbulence-model suggestion, first-cell height for y⁺ = 1 and 30, suggested domain/cells and **safe `locationInMesh`**. |
| Meshing | `blockMesh`, `snappyHexMesh` (surface/volume refinement, distance refinement, refinement boxes, boundary layers) and `cfMesh` (`cartesianMesh`, internal or external domain, max/min cell size). **2D** option with `blockMesh`: one cell layer along z and `front`/`back` patches of type `empty`; `snappyHexMesh` and `cfMesh` do not create those patches, so 2D is rejected with them. `checkMesh` parsing; degenerate meshes reported as invalid. cfMesh is built into the worker image (see [Known limitations](#known-limitations)). |
| Physics | Steady/transient, incompressible/compressible, isothermal/heat transfer, laminar / k-ω SST / k-ε / Spalart–Allmaras, material library, gravity. |
| Boundary conditions | Per-patch editor, validated against the patches that really exist (HTTP 422 with the list of available patches otherwise). |
| Solver | Whitelisted solvers, serial or MPI (`decomposePar`/`reconstructPar`), cooperative cancel, timeout, per-case Redis lock. |
| Monitoring | Live log + initial-residual chart over WebSocket (polling fallback). |
| Results | Server-side slice, clip, streamlines, iso-surface, colormaps, time slider, screenshot, CSV export, automatic thumbnails on the dashboard. **Forces** panel with Cd/Cl/Cm over time, centre of pressure and balance. |
| Files | File browser, plain-text editor for any dictionary (offline, no CDN), ZIP download of a case, CSV export of forces and residuals. |
| Access | Local accounts with `admin`/`user` roles, login with HttpOnly session cookie, session stored in Redis (in-memory fallback), scrypt hash, rate-limited login, logout in the top bar. Own and shared cases. Scripts and CI can still use the `API_KEY` header (not in the JS bundle). |

## Requirements

| Item | Version |
|---|---|
| Docker + Docker Compose plugin | 24+ / v2 |
| Node.js (only to build the frontend) | 20 LTS |
| RAM | 8 GB minimum, 16 GB+ recommended for meshes above ~5 M cells |
| Disk | 10 GB for images + space for cases |
| Browser | Recent Chrome, Edge or Firefox with WebGL 2 |

The worker image is based on Ubuntu 22.04 with **OpenFOAM ESI v2406**
(`openfoam2406-default`). OpenFOAM Foundation versions (e.g. 11) are **not**
supported: dictionary keywords and utilities differ.

## Installation

### Linux / macOS

```bash
git clone https://github.com/serpis172/openfoam-webui.git
cd openfoam-webui
cp .env.example .env
# edit .env: REDIS_PASSWORD (alphanumeric only, e.g. `openssl rand -hex 16`)
#            API_KEY        (e.g. `openssl rand -hex 32`)
#            AUTH_PASSWORD  (optional: enables the login page)
bash scripts/setup.sh
```

`scripts/setup.sh` verifies Docker/Compose, builds the images (the frontend is
built **inside** the API image, so Node is not needed on the host) and starts the
stack. Open <http://localhost:8000>.

### Windows (WSL2)

1. Install **Docker Desktop** and enable *Use the WSL 2 based engine* and the
   integration for your Ubuntu distribution.
2. Clone the repository **inside the Linux filesystem** (`~/openfoam-webui`), not
   under `/mnt/c`: bind mounts on `/mnt/c` are slow and break file watching.
3. Run the commands of the Linux section.

### Updating

```bash
git pull
docker compose up -d --build   # rebuilds the API (frontend included) and the worker
```

Case data lives in the `cases` Docker volume and is not touched by rebuilds.
When a release **removes** files (see the changelog), apply it as a full copy with
`rsync -a --delete` rather than copying single files, otherwise stale modules stay behind.

## Configuration

All settings are environment variables read from `.env`.

| Variable | Default | Meaning |
|---|---|---|
| `REDIS_PASSWORD` | — (required) | Redis password. Alphanumeric only (it is embedded in a URL). |
| `API_KEY` | empty | For scripts and CI: if set, every `/api` call needs the `X-API-Key` header; the WebSocket authenticates with its first message. The UI uses session-cookie login; with `API_KEY` set an account is required. **Set it before exposing the service.** |
| `AUTH_MODE` | `auto` | `auto` turns the login on as soon as a password is set, `password` forces it, `off` disables it. |
| `AUTH_USERNAME` | `admin` | Login user name. |
| `AUTH_PASSWORD` | empty | Login password. Leave empty and no login page appears. |
| `AUTH_PASSWORD_HASH` | empty | Alternative to `AUTH_PASSWORD`: a scrypt hash made with `python -c "from app.sessions import hash_password; print(hash_password('…'))"` inside `backend/`. |
| `SESSION_TTL_HOURS` | `12` | Session lifetime. |
| `SESSION_COOKIE_SECURE` | `false` | `true` only with HTTPS, otherwise the browser drops the cookie. |
| `CORS_ORIGINS` | `http://localhost:8000,http://localhost:5173` | Allowed browser origins, comma separated. `*` only for development. |
| `ENABLE_TERMINAL` | `false` | Enables the whitelisted command console (`/api/terminal`). |
| `MAX_UPLOAD_MB` | `2048` | Upload size limit. |
| `MAX_CASES` | `100` | Maximum number of cases. |
| `JOB_TIMEOUT_SECONDS` | `86400` | Total budget of a job. The solver may use all of it; short steps have their own shorter limit (`blockMesh` 15 min, `checkMesh` 10 min, `snappyHexMesh`/`reconstructPar`/`foamToVTK` 1 h). |
| `DEFAULT_PROCESSORS` | `4` | Default MPI ranks. |

`VITE_API_KEY` was removed: no API key is embedded in the JavaScript bundle any more. The browser uses session-cookie login (`AUTH_PASSWORD` as bootstrap admin, then more accounts from Settings → Users). Admins see all cases and manage users; standard users see their own cases and those shared with them (Share button in the project). For Internet exposure still put a TLS reverse proxy in front.

## The workspace

![Workspace](images/04-mesh.png)

* **Left — step tree.** *Geometry → Mesh → Physics → Boundary conditions →
  Simulation → Results → Files*. Icons: ✔ done, ⚠ needs attention (e.g. invalid mesh,
  failed run), spinner = job in progress, ○ to do.
* **Centre — viewport.** Always on screen; its content follows the step: the STL
  (with the computational-domain wireframe and a **green dot at `locationInMesh`**),
  the generated mesh, or the results. Toolbar: wireframe, domain/seed overlay,
  reset view, PNG screenshot.
* **Right — properties.** The form of the current step. Drag the separator to resize.
* **Top-right of the header** shows *Saved* / *Saving…* — every change is written
  to the server about a second after you stop typing.

## Step-by-step reference

### 1. Geometry

Upload an STL (drag & drop). Then use **Analysis and suggestions**:

1. Enter the free-stream speed (flow goes along **+X**).
2. **Analyse** → metrics, Reynolds number, regime, suggested model, first-cell
   heights, blockage ratio and any warnings (open surface, inward normals, geometry that
   looks like millimetres).
3. **Repair** closes small holes, re-orients normals and removes degenerate
   faces. The original is kept in `constant/triSurface/.original/`.
4. **Apply suggestions** fills domain, cell counts, surface refinement,
   first layer thickness, turbulence model and the safe seed point in one go.

### 2. Mesh

* **blockMesh** — uniform structured box; no STL needed.
* **snappyHexMesh** — castellated + snap (+ layers) around your STL.
  **Seed point (`locationInMesh`)** must be *inside the fluid and outside the
  solid*. The viewport shows it as a green dot; the form turns red if it is
  outside the domain.
* **cfMesh** — `cartesianMesh` from the STL. Choose *internal* to mesh the volume
  inside a closed surface, or *external* to mesh the box around it (the app builds
  the domain surface with named patches). Set the max and min cell size.
  The worker needs the `cartesianMesh` binary in the image.
* **Generate mesh** runs the mesh job (`blockMesh` / `snappyHexMesh` / `cartesianMesh`, `checkMesh`,
  `foamToVTK`) and shows the result. If the mesh is empty or has inverted cells
  you get a red box with the reason instead of a crash.

### 3. Physics

Choose analysis type, compressibility, thermal model, turbulence model and
material. The solver is derived from these choices (`simpleFoam`, `pimpleFoam`,
`rhoSimpleFoam`, `rhoPimpleFoam`, `buoyantSimpleFoam`, `buoyantPimpleFoam`, …).
`interFoam` is now available for incompressible free-surface (two-phase) flows:
it generates `alpha.water`, the two-phase `transportProperties`, `setFieldsDict`
and runs with `setFields` before the solver. Compressible multiphase solvers
are not supported.

### 4. Boundary conditions

One row per patch of the mesh. Pick a type (velocity inlet, pressure outlet, wall,
symmetry, …) and its parameters. Names are validated against the patches that
exist; a mismatch returns the list of valid ones.

### 5. Simulation

*Run parameters*: inlet speed, iterations (steady) or end time (transient), write
interval, Δt, **clean start**, and the **linear-solver accelerator**. **Start**
queues the job; the table shows status/step; the residual chart and log update
live. **Cancel** stops the solver process group cleanly.

### 6. Results

The top of the page holds **Forze e coefficienti**: Cd, Cl and Cm over time, the **centre of pressure**
(`r = (F × M)/|F|²`) and the **balance** check, that is the residual moment about that point. Speed, area,
density and chord of reference can be changed: a coefficient only means something against a reference.
The rest of the page is the viewer described in the next section.

## Results viewer

![Results](images/10-risultati-clip.png)

Choose the **field** (scalars; vectors are shown as magnitude), **colormap**,
automatic or manual **range**, and **time** (slider when several times exist).
Layers:

| Layer | Meaning |
|---|---|
| Domain surface | Boundary of the whole domain, adjustable opacity. |
| Slice plane | Cut by a plane normal to X/Y/Z at a relative position. |
| Clip | Removes half of the volume and shows the cut. |
| Streamlines | Integrated from an N×N seed grid near the inlet, coloured by speed. |
| Iso-surface | Surface where the field equals a chosen value. |

*Why server-side?* The solver writes `internal.vtu`, a VTK **unstructured grid**.
vtk.js (checked against its XML reader list) provides readers for PolyData and
ImageData only, so a `.vtu` cannot be opened in the browser directly. PyVista
reads the volume once (cached), computes the geometry and sends only the result
in a compact binary format (`OFB1`, see [API](API.md#binary-format-ofb1)).

## GPU acceleration (experimental)

OGL ([OpenFOAM Ginkgo Layer](https://github.com/hpsim/OGL)) offloads linear
solvers to OpenMP/CUDA/HIP. Status: **implemented but not verified on
hardware in this repository.**

1. Host with NVIDIA GPU, driver and `nvidia-container-toolkit`.
2. `docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d --build`
3. In *Simulation → Run parameters* choose *CUDA*.

The generator then writes `libs ("libOGL.so");` in `controlDict` and `solver GKOCG; executor cuda;` for
the pressure equation in `fvSolution`. Speed-ups depend on the case and hardware —
benchmark before relying on any number. If `libOGL.so` is missing the solver aborts
with a clear OpenFOAM error.

## Troubleshooting

### Setup and startup

| Symptom | Cause / fix |
|---|---|
| `Authentication required` in jobs | `REDIS_PASSWORD` contains characters that need URL escaping. Use alphanumerics only. |
| Jobs never start | `docker compose ps`; check the `redis` and `worker` logs. `GET /api/health` reports `"redis": false` when Redis is unreachable. |
| 401 on every request | Session expired: log in again. Scripts using `API_KEY` should check the `X-API-Key` header; the browser uses the session cookie, not the API key. |
| Blank page after update | Old image still running or browser cache: `docker compose up -d --build`, then hard-refresh. |

### Meshing

| Symptom | Cause / fix |
|---|---|
| "Mesh with 0 cells" | `locationInMesh` inside the solid or outside the domain. Use **Analysis → Apply suggestions** or place the green dot in free fluid. |
| Geometry disappears after snapping | Open surface. Run **Repair**; check units (mm vs m). |
| Many inverted cells | Inward normals or self-intersections. Repair, then inspect the STL in a CAD tool. |
| Layers collapse | First-layer thickness too large for the local cell size; lower it or increase surface refinement. |
| `Patch not found` (422) | A boundary condition names a patch that the mesh does not have. |

### Simulation

| Symptom | Cause / fix |
|---|---|
| "Simulazione già in corso" (409) | Another job holds the case. Wait, or cancel it. The lock expires by itself ~2 minutes after a worker dies. While the case is locked, saving dictionaries in the Files page, uploading, deleting files and repairing an STL also answer 409 (only `ui_state.json` stays writable). |
| Residuals flat/absent | Charts show **initial** residuals from the solver log; check the log tab. |
| Floating point exception at start | Inlet velocity/turbulence values or mesh quality; check `checkMesh` in the mesh report. |

### Development

`make test` runs everything. Frontend dev server: `cd frontend && npm run dev` (proxies `/api` incl. WebSocket to `localhost:8000`).

## Testing

```bash
cd backend && pip install -r requirements-dev.txt && pytest tests -q
cd worker  && pip install -r requirements-dev.txt && xvfb-run -a pytest tests -q
cd frontend && npm ci && npm run typecheck && npm test
```

Tests that need a real OpenFOAM installation live in `backend/tests/integration`
and are skipped when `blockMesh` is not on `PATH`. CI (`.github/workflows/ci.yml`)
runs all three suites and builds the Docker images.

**Honest scope note:** the generated OpenFOAM dictionaries are validated
syntactically (re-parsed with foamlib), by unit tests and by integration tests
that run `blockMesh`, `snappyHexMesh`, the solver and `foamToVTK` on a real
OpenFOAM 2412 installation (see `backend/tests/integration/`). New solver/mesher
combinations should still be checked on a machine with OpenFOAM before relying on
them.

## Security

* Optional password login: scrypt hash, session in Redis (or in memory without Redis), HttpOnly cookie, login rate limit. The login page replaces the whole app until the session exists.
* Optional API key (`X-API-Key`), constant-time comparison; WebSocket authenticates with a first message, never in the URL.
* All paths are resolved with `safe_join` (no traversal); case ids are validated.
* Solvers and terminal commands are whitelisted; no shell is used.
* Values written into OpenFOAM dictionaries are typed/whitelisted (`FunctionObject` names, patches, fields included) — no free text reaches `controlDict`.
* Upload extension/size limits; CORS origins configurable.
* The terminal is **off by default**.

## Project structure

```
backend/   FastAPI app (routers, models, foam_templates/, geometry_analysis.py, results_service.py)
worker/    Celery tasks (tasks.py, case_lock.py, mesh_export.py, thumbnails.py)
frontend/  React + Vite + three.js workspace
scripts/   setup.sh, backup.sh, cleanup.sh, demo_data.py
docs/      en/ it/ images/
```

## Known limitations

* cfMesh is supported end to end: `worker/Dockerfile` now builds it from source
  (fork ported to OpenFOAM v2406) and installs `cartesianMesh` into the image.
* No named selections / per-region refinement from the 3D view.
  See [`ROADMAP.md`](../../ROADMAP.md) for status and rationale.
* Local accounts are managed in Settings → Users (admins only); SSO/LDAP or fine-grained per-file permissions need an authenticating reverse proxy.
* One worker process runs up to two jobs at a time (`--concurrency=2`,
  `--prefetch-multiplier=1`): two different cases run in parallel, while two jobs on the
  same case are still rejected by the per-case Redis lock. MPI jobs share the container's
  8 CPUs: high `processors` values in two concurrent jobs can oversubscribe the machine.
* Results processing holds **one** volume at a time in memory, without the cell
  arrays after the cell→point conversion. A large volume takes hundreds of MB, so
  more cache entries can run the API out of memory.
* The UI language is Italian; the documentation is bilingual.
* Project templates (Internal Flow, External Aerodynamics, …) change only the
  solver and the initial physics: boundary conditions and mesh are not pre-filled,
  so review them before generating.
