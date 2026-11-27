# Technical audit — November 2026

Scope: the whole repository (`backend/`, `worker/`, `viz/`, `frontend/`,
CI, scripts, documentation). The goal was to make an existing
installation usable end to end, not to add features.

Method: static review of every module, execution of the existing test
suites, TypeScript typecheck, ESLint, production build, and targeted new
tests for the bugs found. Docker images and real OpenFOAM runs were
**not** executed in the audit environment (no Docker/OpenFOAM there);
that gap is listed under [Verification](#verification).

## Findings and fixes

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | Critical | The wizard was never hydrated from the saved case. Opening a project (or reloading) restored defaults; the first save overwrote the stored mesh, geometry and boundary conditions with empty values. | `configToWizard()` / `hydrateFromConfig()` map the server config back into the store; `ProjectLayout` hydrates once per project. |
| 2 | Critical | Default boundary conditions were an empty list. Saving produced a `0/U`/`0/p` with no `boundaryField`, so the solver failed with `Cannot find patchField entry`. | Valid `inlet`/`outlet`/`walls` defaults in the store and on the server; the STL patch BC is added automatically. |
| 3 | Critical | `location_in_mesh` was hardcoded to `[0,0,0]` in the mapper and not editable in the UI: the documented default failure (point inside the solid → zero-cell mesh). | New `locationInMesh` setting, editable field, sane default (domain corner), mapped both ways. |
| 4 | Critical | k-epsilon and Spalart-Allmaras generated `0/k` + `0/omega` and no `nut`: the solver looked for `0/epsilon` or `0/nuTilda` and stopped. | `write_turbulence_fields()` writes the fields of the selected model plus `nut`; fvSchemes/fvSolution cover `epsilon`/`nuTilda`. |
| 5 | Critical | Compressible non-buoyant solvers (`rhoSimpleFoam`, `rhoPimpleFoam`) got no `0/T`, no `0/alphat`, kinematic pressure dimensions and no `div(phid,…)` scheme. | Energy fields are generated for every compressible solver; pressure dimensions follow compressibility; pressure-coupling schemes added. |
| 6 | High | Symmetry/empty/wedge patches received `fixedValue`/`zeroGradient` in U/p/T: physically wrong for topology patches. | Topology patch types propagate to every field. |
| 7 | High | The generated `controlDict` used the metadata solver while the rest of the case used `config.physics.solver`; changing solver produced inconsistent cases. | The physics config is the single source of truth; metadata is synchronised on save. |
| 8 | High | Setting `API_KEY` made every UI request 401: the bundle never received `VITE_API_KEY`. | `setup.sh` / `make frontend` inject `VITE_API_KEY` from `.env`; documented as a build-time step. |
| 9 | High | API errors were flattened to `new Error(message)`; FastAPI 422 details rendered as `[object Object]`. | `ApiError` keeps status/detail and formats validation errors readably. |
| 10 | High | Boundary validation was one-directional: a BC set that omitted an existing mesh patch was accepted and failed at solver start. | The model now also rejects missing BCs, naming the patches. |
| 11 | High | After reload there was no way to select an already-uploaded STL; `mesh.stl_file` came only from a `File` object in memory. | Geometry list from `/api/files/{id}/list` with a **Use** action, persisted in the store. |
| 12 | Medium | Mesh preview was exported as `.gltf`, which may reference an external buffer the browser cannot fetch. | Export `.glb` (single self-contained file); empty-surface guard. |
| 13 | Medium | Cancel used `revoke(terminate=True)`, killing the Celery child and orphaning the OpenFOAM process group. | Revoke without terminate; the worker kills the process group via the Redis flag. |
| 14 | Medium | Jobs were queued without re-validating a hand-edited `config.json`; failures appeared after the case had been cleaned. | `jobs.py` validates with `CaseConfig` and returns a readable 400 before queueing. |
| 15 | Medium | Geometry extension checks only covered `.stl`/`.obj`; the UI advertised STEP, which OpenFOAM cannot mesh. | Extension allowlist enforced for `constant/triSurface`; UI matches the backend. |
| 16 | Medium | `PUT /text` had no size limit while `GET` had 2 MB. | 2 MB limit on save too. |
| 17 | Medium | `setup.sh` left the example Redis password and did not inject the API key. | Random password generated, key injected, bounded health check. |
| 18 | Medium | `VIZ_PORT` was ignored; the viewer URL was `http://…:8081`, breaking HTTPS deployments. | Compose uses `${VIZ_PORT}`; the UI honours `VITE_VIZ_URL` and the page protocol. |
| 19 | Medium | Boundary presets referenced patches (`farfield`, `body`, `hotFins`) that blockMesh never creates, producing invalid configs; applying one also dropped the geometry BC. | Presets use `inlet`/`outlet`/`walls` only and preserve geometry BCs. |
| 20 | Medium | `lint` script referenced a missing ESLint dependency/config; no frontend tests existed. | ESLint 8 + typescript-eslint config; Vitest with mapping/hydration tests. |
| 21 | Low | Stale duplicate tests in `backend/test/` expected the old `case_id` API and broke a bare `pytest`. | Removed; `pytest.ini` pins `tests/` for backend and worker. |
| 22 | Low | Bogus root `package-lock.json` with no `package.json`; typo directory `.github/workflow/`. | Removed. |
| 23 | Low | CI ran only backend tests and `npm install`; documentation claimed worker/integration jobs and SSE polling that did not exist. | CI runs backend, worker, frontend lint/test/build, plus `openfoam-integration` (real OpenFOAM v2406 via `gerlero/setup-openfoam`, weekly schedule and on demand); docs corrected. |
| 24 | Low | Test tooling (`pytest`, `httpx`) was installed in the production backend image. | Split into `requirements-dev.txt`. |
| 25 | Low | Version reported by the API was `3.0.0` while the frontend was `4.0.0`. | Single `__version__ = 4.0.0` used by FastAPI and `/api/health`. |
| 26 | Low | Missing favicon (`/vite.svg`), inconsistent product name. | Project favicon and one product name. |
| 27 | Critical | `pisoFoam`/`icoFoam` received a `PIMPLE` block in `fvSolution`; the solvers read `PISO`. | `solver_algorithm()` distinguishes SIMPLE/PIMPLE/PISO; `nCorrectors` is emitted for PISO/PIMPLE. |
| 28 | Critical | `rhoSimpleFoam`/`rhoPimpleFoam` received `heRhoThermo`, which belongs to buoyant solvers. | `hePsiThermo` for non-buoyant compressible, `heRhoThermo` for buoyant. |
| 29 | High | `interFoam` was advertised as supported but its multiphase fields (`alpha.water`, `phaseProperties`) are never generated. | Removed from backend/worker/frontend allowlists and docs. |
| 30 | High | Compressible non-buoyant cases accepted liquids but always generated perfect-gas air thermodynamics. | All compressible solvers now require air, like the buoyant ones. |
| 31 | Medium | `/validate` patch parsers matched nothing (`boundary {` is not polyMesh syntax; blockMesh uses parentheses), so its boundary checks never ran. | Dedicated blockMesh and polyMesh parsers, covered by unit tests. |
| 32 | Medium | A hand-edited, invalid `config.json` made `GET /cases/{id}` return 500, so the project could not even be opened to fix it. | The case opens with an empty config and a visible `config_error` toast; runs stay blocked by the precise pre-queue validation. |
| 33 | Low | Cloning a case copied its run history and a stale `.mesh_lock`. | Clones start with no runs and no lock. |
| 34 | Medium | Backend derived the cases folder from `DATA_ROOT`, while the worker read a separate `CASE_ROOT`; changing one made them work on different folders. | One `DATA_ROOT`; all services use `$DATA_ROOT/cases`. |

## Verification

Commands run in this workspace:

```bash
cd backend && python -m pytest tests -q
cd worker  && python -m pytest tests -q
cd frontend && npx tsc --noEmit
cd frontend && npm run lint
cd frontend && npm test
cd frontend && npm run build
```

Results:

- backend: **108 passed, 4 skipped** (the 4 skipped are the real-OpenFOAM
  integration tests; they run in CI, not in this sandbox).
- worker: **46 passed**.
- frontend typecheck: clean.
- ESLint: **0 errors, 0 warnings**.
- Vitest: **9 passed** (mapping and hydration round-trips).
- production build: success.

Not verified here:

- `docker compose build` and runtime: Docker is not available in the
  audit sandbox. The Dockerfiles and Compose file were reviewed, not
  built.
- Real OpenFOAM meshing/solving: no OpenFOAM installation in the audit
  sandbox, so the integration suite was never executed here. The
  `openfoam-integration` CI job now installs OpenFOAM v2406 and runs it on
  every push/PR, weekly, and on demand; the first CI run is the real
  verification.
- Browser interaction: no manual click-through; UI correctness beyond
  typecheck/build and the mapping tests is not claimed.

## Remaining known limitations

1. **API key in the frontend bundle** — a design limit of a single static
   key without server sessions. Protect wider deployments with a reverse
   proxy that authenticates users.
2. **Shared viewer state** — one trame process; all tabs see the same
   loaded case and camera state.
3. **One job at a time** — worker concurrency is 1 and CPU/RAM are not
   partitioned per job.
4. **No database** — case metadata is JSON on disk; concurrent edits from
   multiple API workers are not supported.
5. **Large chart chunk** — ECharts is ~1 MB minified; acceptable for a
   local tool, could be lazy-loaded.
6. **No end-to-end browser test** — no Playwright suite, so the UI flow
   (wizard → save → run → results) is not exercised automatically.
7. **No licence file** — redistribution rights are not granted yet.

## Recommended next steps

1. Add a Playwright smoke test for the wizard → save → run flow.
2. Add a small API-level test for `/jobs/run` validation and for
   cancellation semantics with a fake Redis.
3. Lazy-load the Results route to cut the initial bundle below 500 kB.
4. Replace the static API key with a session-based auth layer if the
   project needs multi-user or Internet exposure.
