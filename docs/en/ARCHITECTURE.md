# Architecture

> 🇮🇹 [Versione italiana](../it/ARCHITECTURE.md) · [Manual](README.md) · [API](API.md)

## Overview

```mermaid
flowchart LR
  B[Browser<br/>React + three.js] -- REST /api --> A[API<br/>FastAPI]
  B -- WebSocket /api/jobs/case/:id/ws --> A
  A -- send_task --> R[(Redis)]
  R -- tasks --> W[Worker<br/>Celery + OpenFOAM ESI]
  W -- Pub/Sub case:id:events --> R
  R -- events --> A
  W <-- files --> V[(cases volume)]
  A <-- files --> V
  A -- PyVista --> V
```

Three long-running services plus Redis:

| Service | Image | Responsibility |
|---|---|---|
| `api` | python:3.12-slim | REST + WebSocket, dictionary generation (`foam_templates/`), geometry analysis (`geometry_analysis.py`), results post-processing (`results_service.py`), static frontend. |
| `worker` | Ubuntu 22.04 + OpenFOAM ESI v2406 | Runs `blockMesh`, `snappyHexMesh`, `checkMesh`, solvers, `foamToVTK`; exports mesh preview (GLB) and thumbnails; publishes live events. |
| `redis` | redis:7 | Celery broker/result backend, Pub/Sub events, per-case lock, cancel flags. |

The API and the worker share the `cases` volume (`/data/cases/<case_id>/`). There is
**no separate viewer service** any more (the trame container was removed).

## Life of a case

1. **Create** — `POST /api/cases/` creates `case.json` and a default `config.json`.
2. **Upload** — STL to `constant/triSurface/`. **Analyse** — `POST /api/geometry/{id}/analyze` (with `repair=true` it
   rewrites the STL, so it answers 409 while a job runs).
3. **Save configuration** — `POST /api/cases/{id}/config` validates the whole `CaseConfig`
   (Pydantic), refuses if the case is busy (409), generates every dictionary for `config.physics.solver`
   (the `solver` in `case.json` is updated to match) and re-parses each with foamlib (`assert_parses`).
4. **Mesh / Run** — `POST /api/jobs/mesh|run`: the API revalidates `config.json`
   (422 on error), checks the Redis lock (409 if busy), enqueues the Celery task.
5. **Worker** — acquires `lock:case:<id>` (`SET NX EX 120`, refreshed every ≥10 s, released by a Lua
   compare-and-delete), runs each OpenFOAM step in its own process group, and while the process runs
   tails the log and publishes `log` / `residuals` / `step` events on `case:<id>:events`.
6. **Post** — `foamToVTK`, `checkMesh` parsing, `mesh_report.json` / `report.json`, thumbnails.
7. **Watch** — the browser WebSocket receives a snapshot (current residuals + log tails) and then the live events.
8. **Results** — `/api/results/{id}/…` reads the VTK volume (single-entry cache, cell arrays dropped after the
   cell→point conversion), computes slice/clip/streamlines/iso on demand and returns compact binary geometry (`OFB1`).

## Key design decisions

### Dictionary generation is typed, then verified
No free text reaches an OpenFOAM file: numbers are typed by Pydantic, names must match a regex or whitelist
(`FunctionObject.name/patches/fields`, solver, boundary condition types). After writing, every dictionary is
re-read with foamlib; a syntax error becomes an HTTP 422 naming the file. Field files (`0/*`) are written
natively with foamlib; `blockMeshDict`/`snappyHexMeshDict` stay as templates because foamlib cannot represent
OpenFOAM's heterogeneous `blocks`/`vertices` lists — verification replaces the "no f-strings" ideal.

### Case lock in Redis (not `fcntl`)
A file lock only protects processes sharing a kernel and does not see a queued job. The Redis lock is
atomic, has a short TTL refreshed by the running step (a dead worker frees the case in ≤ 2 minutes) and
releases only if the token matches. The API pre-checks the same key to answer 409 immediately, for every write
into the case: configuration save, dictionary editor, upload, file delete, STL repair. Only `ui_state.json` is
exempt from the pre-check, because OpenFOAM never reads it and blocking it would only break the wizard autosave.
The TTL is refreshed inside `run_step` and around the long non-solver phases (thumbnails, GLB export, log parsing),
which could otherwise outlive 120 s while the job was still working.

### Cooperative cancellation
`revoke(terminate=True)` kills the Celery pool process *before* it can stop OpenFOAM, leaving `mpirun` orphaned.
Cancel therefore sets `cancel:<job>`; `run_step` polls it every 250 ms and sends SIGTERM (then SIGKILL after 5 s)
to the **process group**.

### Initial residuals
Charts plot the solver's *Initial residual*: it is the convergence criterion. The *Final* residual depends on the
linear-solver tolerance and stays flat (e.g. 10⁻³ for p) even when the solution does not converge.

### Mesh preview without a GPU/display
The mesh preview is written as GLB with trimesh from numpy buffers. The previous implementation used a VTK render
window, which needs an X display even "off screen" and failed silently in the worker image. Thumbnails do render, so
the worker starts under `xvfb-run`.

### Server-side results
vtk.js has no reader for `vtkUnstructuredGrid` (the format of `internal.vtu`), so the browser cannot load the
volume. The server computes the geometry; the client colours it (colormaps are applied in the browser, so changing
colormap or range is instantaneous and needs no request).

### Pin of `vtk==9.3.1`
`pyvista==0.43.2` crashes with `vtk >= 9.4` (`AttributeError: _association_complex_names`); the pin is in
`backend/`, `worker/` requirements.

### State persistence
The wizard state lives in a Zustand store hydrated from `ui_state.json` (a file in the case) and saved debounced;
`config.json` remains the OpenFOAM-facing, lossy representation.

## Directory map

```
backend/app/
  main.py                 app factory, CORS, health, routers
  models.py               CaseConfig & friends (all validation)
  security.py             API key, safe_join, case-id validation
  foam_templates/         dicts.py (system/constant), fields.py (0/*), solver_info.py
  geometry_analysis.py    STL metrics/repair/flow/domain suggestions
  results_service.py      VTK → slice/clip/streamlines/iso, OFB1 codec
  routers/                cases, files, jobs (+WebSocket), geometry, results, terminal, validation
worker/
  tasks.py                Celery tasks, run_step, log tailing, check-mesh parsing
  case_lock.py            Redis lock
  mesh_export.py          mesh inspection + GLB export
  thumbnails.py           result thumbnails
frontend/src/
  components/layout/      AppShell, ProjectLayout (3 panels)
  components/viewport/    ProjectViewport, ResultsScene, OfbLayers, STL/GLTF loaders
  features/               geometry, mesh, physics, boundaryConditions, simulation, results, files, projects
  stores/ hooks/ lib/     wizardStore, resultsStore, viewportStore; persistence & WebSocket hooks; ofb/colormaps/config mapping
```

## Known limitations

See the manual's [limitations](README.md#known-limitations) and [`ROADMAP.md`](../../ROADMAP.md).
