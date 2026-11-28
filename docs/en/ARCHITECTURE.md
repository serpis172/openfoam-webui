# Architecture

*[🇮🇹 Leggi in italiano](../it/ARCHITECTURE.md)*

Four Docker services and one shared data volume. No reverse proxy: the
React frontend and the API are served by the same FastAPI process on
port 8000; the 3D viewer is a separate service on `VIZ_PORT`.

```
                    ┌──────────────────────────────┐
   browser ───────▶ │ api (FastAPI, :8000)         │
                    │  /api/*  +  built frontend   │◀── frontend/dist
                    └───────────┬──────────────────┘
                                │ celery send_task()
                                ▼
                    ┌──────────────────────────────┐
                    │ redis                        │  broker + result
                    │  (password required)         │  backend + cancel
                    └───────────┬──────────────────┘
                                ▼
                    ┌──────────────────────────────┐
                    │ worker (Celery, conc=1)      │  blockMesh /
                    │ OpenFOAM 2406 in the image   │  snappyHexMesh /
                    └───────────┬──────────────────┘  solver / foamToVTK
                                ▼
                    ┌──────────────────────────────┐
   browser ───────▶ │ viz (trame + PyVista)        │  reads cases read-only
                    └──────────────────────────────┘

        shared volume "cases" → /data/cases/{case_id}/
        (api and worker read-write · viz read-only)
```

## Life of a case

1. **Create** — `POST /api/cases/` writes `case.json` and a complete
   default `config.json` (physics + inlet/outlet/walls). The ID is a
   server-generated hex UUID.
2. **Upload geometry** — `POST /api/files/{case_id}/upload/{path}`
   streams 1 MB chunks to `constant/triSurface/`, enforcing the size
   limit during the stream. The file name (minus extension) becomes the
   `snappyHexMesh` patch name.
3. **Configure** — the UI sends the wizard state to
   `POST /api/cases/{case_id}/config`. The API validates it with the
   Pydantic models in `models.py` and writes every OpenFOAM dictionary.
   The generated `controlDict` uses `config.physics.solver` as the
   application: the metadata field cannot diverge from the physics.
   Boundary validation is bidirectional: every BC must name an existing
   patch **and** every mesh patch must have a BC.
4. **Generate mesh** — `POST /api/jobs/mesh` validates `config.json`,
   queues `tasks.generate_mesh_only`, and returns the Celery job ID.
   The worker pre-checks the required files, takes a per-case file lock,
   runs `blockMesh` (and `snappyHexMesh -overwrite` when selected) then
   `checkMesh`, and writes `postProcessing/mesh_report.json`. Invalid
   meshes (0 cells, inverted cells, extreme skewness/non-orthogonality)
   stop before `foamToVTK` and before the solver.
5. **Run** — `POST /api/jobs/run` validates the configuration again and
   queues `tasks.run_openfoam_case`: mesh → `decomposePar` (if
   `processors > 1`) → solver (`mpirun -np N … -parallel` or serial) →
   `reconstructPar` → `foamToVTK`. Each step writes `log.<step>`.
6. **Cancel** — `POST /api/jobs/{job_id}/cancel` sets `cancel:{job_id}`
   in Redis and revokes the task if still queued. The worker checks the
   flag every second and kills the whole process group (the OpenFOAM
   subprocess and its MPI children), not just a PID. The Celery worker
   itself is not terminated, so it can clean up.
7. **Monitor** — the UI uses TanStack Query polling: run list every 3–8 s
   and residuals/logs every 2–3 s. `GET /api/jobs/case/{id}/stream` is an
   SSE endpoint available to API clients, but the current UI does not use
   it; 2 s latency is irrelevant for jobs lasting minutes to hours.
8. **Results** — `viz` mounts the same cases volume read-only and loads
   the VTK files produced by `foamToVTK`. It follows new timesteps with a
   3 s poll and is embedded via an iframe in the Results page.

## Frontend state

The backend configuration is the source of truth. When a project is
opened, `ProjectLayout` fetches `GET /api/cases/{id}` and hydrates the
wizard store once per project (mesh, physics, boundary conditions and
the selected STL). Refetches caused by uploads do not overwrite
in-flight edits. Before this, the wizard always started from defaults
and the first save replaced the stored configuration with an empty one.

`buildCaseConfig` and `configToWizard` in
`frontend/src/lib/configMapping.ts` are the two directions of the
mapping; they are covered by Vitest unit tests.

The SOLVER is derived from the physics choices
(`steady/transient` × `incompressible/compressible/heat transfer`), so
the panel and the saved configuration cannot disagree.

`VITE_API_KEY` is injected at build time by `setup.sh` / `make
frontend`, because the API lock is an HTTP header that a static bundle
can only know at build time.

## Data on disk

```
/data/cases/{case_id}/
├── case.json             metadata, last job, run history (max 50)
├── config.json           validated configuration (source of truth)
├── 0/                    initial fields (U, p, T, k, omega/epsilon, nut…)
├── constant/             transport/thermo/turbulence, g, polyMesh, triSurface
├── system/               controlDict, fvSchemes, fvSolution, meshers
├── log.<step>            stdout/stderr of every step
├── postProcessing/       mesh_report.json, residuals.json, report.json,
│                         mesh_preview.glb
└── VTK/                  results for the viewer
```

`postProcessing/mesh_preview.glb` is a single binary glTF file, served
through the files API and rendered with three.js.

## Why separate services

- **api** stays responsive in milliseconds while a solver runs for
  hours; heavy work never happens in the request process.
- **worker** owns CPU/RAM (`mem_limit`, `cpus`) and runs one OpenFOAM job
  at a time. OpenFOAM is not thread-safe across cases in this setup.
- **viz** keeps rendering/session state that does not belong in the
  stateless API, and a viewer crash cannot block meshing or job polling.
- **redis** is both the Celery broker/backend and the cancellation flag
  store.

## Validation layers

| Layer | What it protects |
|---|---|
| Browser | immediate feedback, consistent solver/BC choices, STL required for snappyHexMesh |
| Pydantic (`models.py`) | allowed solvers/patch types, domain sanity, BC↔patch coverage, no dictionary injection |
| Job API (`jobs.py`) | re-validates hand-edited `config.json` before queueing |
| Worker (`tasks.py`) | last line before `solver` becomes `argv[0]`; allowlists, file pre-checks, mesh quality gates |
| Mesh validation | rejects unusable meshes before the solver spends hours on them |

## Authentication and live updates

- **Sessions** (`backend/app/sessions.py`, `routers/auth.py`): the password
  is configured through `AUTH_PASSWORD` / `AUTH_PASSWORD_HASH` and checked
  with `hashlib.scrypt`. A successful login creates a random token stored
  in Redis with a TTL and returns it as an `HttpOnly`, `SameSite=Lax`
  cookie. `security.require_auth` accepts that cookie or a valid
  `X-API-Key`, so scripts and CI keep working. Logout deletes the Redis key
  — the session is revoked server-side, not just forgotten by the browser.
  Failed logins are rate-limited per IP. If Redis is unreachable the
  sessions fall back to an in-process store (single uvicorn worker only).
- **WebSocket** (`routers/live.py`): `WS /api/live/case/{id}` authenticates
  with the same cookie during the handshake (browsers cannot set custom
  headers on a WebSocket) and then pushes, once per second, only the log
  tails that changed plus the latest residuals. `VTK/` file listing and
  everything else stay on the HTTP API, which is protected by the normal
  dependency. The frontend keeps HTTP polling as a fallback while the
  socket is not connected.
- **Native viewer**: `ResultsPage` loads vtk.js on demand and renders the
  boundary `.vtp` (and legacy `.vtk`) files produced by `foamToVTK
  -ascii`. Volumes (`.vtu`/`.vtm`) are not supported by vtk.js 38 and stay
  on the Trame viewer.
- **Meshing backends**: `blockMesh`, `snappyHexMesh` and `cfMesh`
  (`cartesianMesh` from `system/meshDict`). The worker holds a Redis
  `SET NX` lock per case around mesh + solve + post, on top of the
  `fcntl` lock, so two workers cannot clean the same case concurrently.

## Known limitations

- One account and no roles: sessions authenticate the single configured
  user. Use a reverse proxy for real multi-user deployments.
- One trame viewer process shared globally: two browser tabs see the same
  viewer state.
- Worker concurrency fixed at one job; running several jobs in parallel
  would require per-job CPU/RAM partitioning.
- No database: case metadata lives in `case.json`.
