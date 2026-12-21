<div align="center">

<img src="docs/images/logo.svg" alt="OpenFOAM Web UI logo" width="168" height="95" />

# OpenFOAM Web UI

**Run OpenFOAM CFD simulations from your browser — geometry, mesh, physics, solver and 3D results in one workspace.**

**Esegui simulazioni CFD OpenFOAM dal browser — geometria, mesh, fisica, solver e risultati 3D in un unico workspace.**

[🇬🇧 Manual](docs/en/README.md) · [🇮🇹 Manuale](docs/it/README.md) ·
[🇬🇧 Tutorial](docs/en/TUTORIAL.md) · [🇮🇹 Tutorial](docs/it/TUTORIAL.md) ·
[🇬🇧 Architecture](docs/en/ARCHITECTURE.md) · [🇮🇹 Architettura](docs/it/ARCHITECTURE.md) ·
[API](docs/en/API.md) · [Deploy](docs/en/DEPLOY.md) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md)

![Results viewer](docs/images/en/08-risultati.png)

</div>

> The screenshots in this repository were produced with a synthetic potential-flow
> dataset around a sphere (generated for the docs, not with a real OpenFOAM run).
> / Gli screenshot usano un dataset sintetico di flusso potenziale attorno a una
> sfera (generato per la documentazione), non una run OpenFOAM reale.

## What it does

OpenFOAM Web UI is a self-hosted workspace that drives OpenFOAM ESI (v2406) for
you: you upload a geometry, check it, mesh it, choose the physics and boundary
conditions, run the solver from a browser and inspect the results in 3D.

```mermaid
flowchart LR
  STL["STL / OBJ / VTK / VTP<br/>geometry"] --> G["Geometry<br/>analyse · repair · transform"]
  G --> M["Mesh<br/>blockMesh · snappyHexMesh · cfMesh"]
  M --> P["Physics<br/>solver · turbulence · material"]
  P --> BC["Boundary conditions<br/>patches validated against the mesh"]
  BC --> S["Simulation<br/>Celery worker + OpenFOAM"]
  S --> R["Results<br/>slice · clip · streamlines · forces"]
  R --> F["Files<br/>dictionaries · logs · ZIP"]
```

## Highlights

- **Three-panel workspace** — step tree · persistent 3D viewport · properties.
  Per-project state is saved on the server (`ui_state.json`) and survives
  reloads; the **Previous/Next** buttons move between the 7 steps and the step
  tree shows the state of each phase. Named patch selections and refinement
  regions can be picked in the 3D viewport.
- **Geometry tools** — STL analysis with watertight check, one-click repair,
  scale, rotate/translate, Reynolds number, turbulence-model suggestion,
  first-cell height for a target y⁺, a safe computational domain and a safe
  `locationInMesh`. Upload formats are configurable
  (`ALLOWED_GEOMETRY_EXTENSIONS`, default `.stl,.obj,.vtk,.vtp`); preview,
  repair and full analysis are STL-only. Open gaps found by the 17th-cycle
  audit are tracked in [`ROADMAP.md`](ROADMAP.md) §17.
- **Robust meshing** — `blockMesh` (box, cylinder, duct O-grid), `snappyHexMesh`
  and `cfMesh` (`cartesianMesh`, internal or external domain). cfMesh ships with
  the OpenFOAM ESI v2406 package (`openfoam2406-default`), `worker/Dockerfile`
  checks `cartesianMesh -help` at build time, and the `cfmesh-runtime` CI job
  runs `cartesianMesh` + `checkMesh` on a demo STL inside the final worker
  image; cfMesh is verified at runtime, not only at build. Degenerate meshes
  (0 cells, inverted cells) are reported as `mesh_valid: false` with an
  actionable message, never a 500. **2D** and **wedge** are available with
  `blockMesh` only.
- **Clear feedback while meshing** — the spinner lives on the Mesh step only;
  the active mesh job is persisted in the browser and adopted from the run
  history, so switching step or reloading keeps the progress bar; the panel
  shows the live tail of the current step log and warns when the Celery worker
  is not running. The XYZ axis gizmo labels both **+/−** directions.
- **Boundary-condition editor** — patch chips and table rows highlight the
  matching faces in the viewport; a click opens the dialog prefilled with the
  patch and sensible defaults. The editor offers the 12 supported types;
  `cyclic` is not offered because the paired `neighbourPatch` cannot be
  configured in this version.
- **Live monitoring** — WebSocket stream of logs and *initial* residuals with
  an application heartbeat (ping every 20 s, close on timeout with code 4408,
  reconnect with backoff); automatic fallback to polling.
- **Resource monitor** — dashboard card with CPU usage per core and per
  physical package (multi-CPU), RAM, GPU(s) (utilisation, VRAM, temperature,
  power) and disk space of `DATA_ROOT` (`GET /api/meta/resources`).
- **Server-side post-processing** — slice, clip, streamlines and iso-surfaces
  computed with PyVista and drawn with three.js. No separate viewer container.
  VTK meshes are kept in a configurable LRU cache (`RESULTS_CACHE_MAX_ENTRIES`,
  `RESULTS_CACHE_BUDGET_MB`); run comparison and PDF reports are built
  server-side.
- **Safe by construction** — every value written into an OpenFOAM dictionary
  is typed or whitelisted, every generated file is re-parsed with foamlib, and
  a per-case Redis lock prevents concurrent jobs on the same case. Case/run
  metadata is indexed in SQLite (`DATA_ROOT/webui.db`, `DATABASE_ENABLED=true`)
  while `case.json` stays the source of truth.
- **Access control** — local user accounts with roles (`admin`/`user`), case
  ownership and sharing, login with HttpOnly session cookie (sessions in
  Redis, scrypt hash, rate-limited login with backoff and trusted-proxy
  handling, revocable sessions). CSRF protection, security headers, fail-closed
  `users.json`. A shared `API_KEY` header stays for scripts and CI; it is never
  embedded in the browser bundle.
- **Bilingual UI and structured errors** — Italian and English interface; API
  errors are `{detail, message, code, params}` with stable codes, all
  translated by the frontend. Optional JSON logs (`LOG_FORMAT=json`) carry a
  `request_id` (`X-Request-ID`).
- **Service control** — `./scripts/webui.sh start|stop|restart|status|logs`,
  `make start|stop|restart` shortcuts and **Restart WebUI / Stop WebUI** buttons
  in **Settings → WebUI service control** (admin only, `WEBUI_CONTROL_ENABLED`).
- **Real-machine verification** — `scripts/real_machine_check.py`
  (`make check-real`) runs 14 HTTP checks on the live stack and writes a report
  in `reports/`.
- **Optional GPU linear solvers** via [OGL](https://github.com/hpsim/OGL)
  (experimental, `docker-compose.gpu.yml`).

## A quick tour

| Dashboard | Geometry analysis |
|---|---|
| ![Dashboard](docs/images/en/01-dashboard.png) | ![Geometry](docs/images/en/03-geometria.png) |

| Mesh | Settings and service control |
|---|---|
| ![Mesh](docs/images/en/04-mesh.png) | ![Settings](docs/images/en/10-impostazioni.png) |

More screenshots (Italian and English, one per step) are in
[`docs/images/it/`](docs/images/it/) and [`docs/images/en/`](docs/images/en/).

## Quick start

```bash
git clone https://github.com/serpis172/openfoam-webui.git && cd openfoam-webui
cp .env.example .env          # set REDIS_PASSWORD (alphanumeric), API_KEY and an admin AUTH_PASSWORD
bash scripts/setup.sh         # builds the Docker images (frontend included) and starts everything
```

Open <http://localhost:8000>. Windows: use WSL2 + Docker Desktop (see the
[manual](docs/en/README.md#installation)).

Day-to-day control (all components: worker, Redis, API/frontend):

```bash
./scripts/webui.sh start     # start everything
./scripts/webui.sh stop      # stop everything (data stays in Docker volumes)
./scripts/webui.sh restart   # restart everything
./scripts/webui.sh status    # container status
./scripts/webui.sh logs      # follow logs
```

`make start`, `make stop` and `make restart` are shortcuts. Administrators also
have **Restart WebUI** and **Stop WebUI** buttons in **Settings → WebUI service
control** (requires the Docker socket mounted in the API, see
`WEBUI_CONTROL_ENABLED`).

## Documentation

| | English | Italiano |
|---|---|---|
| User manual, install, config, troubleshooting | [docs/en/README.md](docs/en/README.md) | [docs/it/README.md](docs/it/README.md) |
| Step-by-step tutorial | [docs/en/TUTORIAL.md](docs/en/TUTORIAL.md) | [docs/it/TUTORIAL.md](docs/it/TUTORIAL.md) |
| Architecture, diagrams, security, ADR | [docs/en/ARCHITECTURE.md](docs/en/ARCHITECTURE.md) | [docs/it/ARCHITECTURE.md](docs/it/ARCHITECTURE.md) |
| REST / WebSocket API | [docs/en/API.md](docs/en/API.md) | [docs/it/API.md](docs/it/API.md) |
| Production deployment (TLS, backup/restore, rotation, quota) | [docs/en/DEPLOY.md](docs/en/DEPLOY.md) | [docs/it/DEPLOY.md](docs/it/DEPLOY.md) |
| Security policy and threat model | [SECURITY.md](SECURITY.md) | — |

Screenshots live in [`docs/images/`](docs/images/) (`it/`, `en/` and shared
diagrams in `diagrams/`). Engineering logs (single language): [`ROADMAP.md`](ROADMAP.md)
(IT, current status and open work), [`CHANGELOG.md`](CHANGELOG.md), and the
history archive in [`docs/archive/`](docs/archive/) (roadmap cycles 1–15, old
remediation prompts and meshing notes).

## License and security

MIT — see [LICENSE](LICENSE). How to report a vulnerability, and the honest
threat model (local accounts with admin/user roles and case sharing; `API_KEY`
is for scripts/CI and is not in the browser bundle) are in
[SECURITY.md](SECURITY.md).

## Credits and third-party components

This project stands on the shoulders of:

| Component | Used for |
|---|---|
| [OpenFOAM (ESI)](https://www.openfoam.com/) | CFD solvers, `blockMesh`, `snappyHexMesh`, `checkMesh`, `foamToVTK` |
| [cfMesh](https://github.com/cfmesh/cfmesh) | `cartesianMesh` (third mesher), ships with the OpenFOAM ESI v2406 package (`openfoam2406-default`); `worker/Dockerfile` checks it at build time; verified at runtime in the `cfmesh-runtime` CI job (demo STL, `checkMesh` with cells > 0) |
| [foamlib](https://github.com/gerlero/foamlib) (Gabriel S. Gerlero) | Reading/writing/validating OpenFOAM files |
| [FastAPI](https://fastapi.tiangolo.com/), [Starlette](https://www.starlette.io/), [Pydantic](https://docs.pydantic.dev/) | REST + WebSocket API, validation |
| [Celery](https://docs.celeryq.dev/) + [Redis](https://redis.io/) | Job queue, Pub/Sub events, distributed lock |
| [PyVista](https://pyvista.org/) / [VTK](https://vtk.org/) | Reading VTK results, slices, clips, streamlines, iso-surfaces, thumbnails |
| [trimesh](https://trimesh.org/) (+ shapely, networkx, SciPy, NumPy) | STL analysis/repair, GLB export |
| [React](https://react.dev/), [Vite](https://vitejs.dev/), [TypeScript](https://www.typescriptlang.org/), [Tailwind CSS](https://tailwindcss.com/), [Radix UI](https://www.radix-ui.com/) / shadcn-style components | Frontend |
| [three.js](https://threejs.org/), [@react-three/fiber](https://docs.pmnd.rs/react-three-fiber), [drei](https://github.com/pmndrs/drei) | 3D viewport |
| [Apache ECharts](https://echarts.apache.org/), [Zustand](https://zustand-demo.pmnd.rs/), [TanStack Query](https://tanstack.com/query) | Residual charts, state, data fetching |
| [OGL — OpenFOAM Ginkgo Layer](https://github.com/hpsim/OGL) / [Ginkgo](https://ginkgo-project.github.io/) | Optional GPU/OpenMP linear solvers |
| [Vitest](https://vitest.dev/), [pytest](https://pytest.org/), [fakeredis](https://github.com/cunla/fakeredis-py) | Tests |

Design references studied during development (no code copied): [RapidCFD-dev](https://github.com/SimFlowCFD/RapidCFD-dev),
[FoamPilot](https://github.com/olaafrossi/FoamPilot), SimFlow (UI layout inspiration).

OpenFOAM® is a registered trademark of OpenCFD Ltd (ESI Group). This project is not affiliated with or endorsed by OpenCFD.
