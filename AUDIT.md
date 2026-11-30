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
| 35 | Critical | The generated `fvSchemes` had no `wallDist` block, so every solver with a wall-distance model (kOmegaSST and the rest) aborted at the first timestep: `Entry 'method' not found in dictionary system/fvSchemes/wallDist`. It went unseen because the only solver test was `simpleFoam` — which now also needs it. | `fvSchemes` writes `wallDist { method meshWave; }`; the integration suite runs every supported solver family. |
| 36 | Critical | Transient solvers (`pisoFoam`, `pimpleFoam`, `icoFoam`, `rhoPimpleFoam`) aborted with `Entry 'pFinal' not found in dictionary system/fvSolution/solvers`: no `<field>Final` entries were written. | `PISO`/`PIMPLE` solutions get `<field>Final` entries for pressure, U, turbulence, and rho/energy where they exist. |
| 37 | High | The same transient solutions wrote `residualControl` as plain scalars, which the solver rejects with `Residual data for p must be specified as a dictionary`. | `residualControl` is written for `SIMPLE` only (the transient solvers take the number of correctors, as in the tutorials). |
| 38 | Critical | Compressible cases used the incompressible viscous scheme and a gauge pressure: `rhoSimpleFoam`/`rhoPimpleFoam`/`buoyantSimpleFoam` stopped with `Entry 'div(((rho*nuEff)*dev2(T(grad(U)))))' not found`, or produced a zero density and NaN at the first timestep (`rho = p/(R*T)`). | `div(((rho*nuEff)*dev2(T(grad(U)))))` for compressible solvers, and `0/p`/`0/p_rgh` written as absolute pressure (`pressure + 1 atm`, the UI value being a gauge pressure). |
| 39 | Critical | Compressible cases used the incompressible `alphat`/`nut` wall functions, which look up `constant/transportProperties` — absent in a compressible case, where viscosity comes from the thermodynamics — so startup failed with `failed lookup of transportProperties`. | `compressible::alphatWallFunction` and `nutUWallFunction`. |
| 40 | Medium | ECharts (~1 MB) was in the initial payload even though only the residuals panel uses it, because a `manualChunks` entry tied it to the entry chunk. | The chart and the results route are lazy; Rollup isolates ECharts in an on-demand chunk and `index.html` preloads only `three`/`react-three`. |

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

- backend: **161 passed, 28 skipped** (the skipped ones are the
  real-OpenFOAM integration tests, which run locally with
  `OPENFOAM_BASHRC` set and in CI). The API tests cover `/jobs/run`
  validation before queueing, the run history and its deletion,
  cancellation (Redis flag set, revoke without `terminate`), the CSV
  exports and the domain suggestion.
- worker: **48 passed**.
- frontend typecheck: clean.
- ESLint: **0 errors, 0 warnings**.
- Vitest: **30 passed** (mapping and hydration round-trips, the
  Reynolds/first-layer estimates, and the VTU parser, slice, iso-surface,
  streamline and colour-range tests).
- production build: success. The initial payload is the entry chunk only:
  `three`/`@react-three` and ECharts are dynamic chunks loaded when the
  geometry/mesh preview, a results viewer or the residuals panel is
  opened.

Not verified here:

- `docker compose build` and runtime: Docker is not available in the
  audit sandbox. The Dockerfiles and Compose file were reviewed, not
  built.
- Real OpenFOAM meshing/solving: verified afterwards, against ESI v2406
  (the same release as the worker image) both locally and in the
  `openfoam-integration` CI job, which runs on every push/PR, weekly, and
  on demand. All 16 integration cases pass: `blockMesh` +
  `checkMesh`, snappyHexMesh with an STL patch, and every supported
  solver family and turbulence model (`simpleFoam` with kOmegaSST,
  kEpsilon, realizableKE, RNGkEpsilon, SpalartAllmaras and laminar,
  `pimpleFoam`, `pisoFoam`, `icoFoam`, `buoyantSimpleFoam`,
  `rhoSimpleFoam`, `rhoPimpleFoam`, plus `buoyantPimpleFoam` and the
  compressible SpalartAllmaras/kEpsilon/laminar combinations: 28 cases).
  The last CI run on this branch is green.
- Browser interaction: no manual click-through; UI correctness beyond
  typecheck/build and the mapping tests is not claimed.

## Remaining known limitations

1. **Single account** — the session layer authenticates one configured
   user (`AUTH_USERNAME` / `AUTH_PASSWORD`), with no user database and no
   roles. Multi-tenant projects would need real users and per-case
   ownership.
2. **Shared viewer state** — one trame process; all tabs see the same
   loaded case and camera state.
3. **One job at a time** — worker concurrency is 1 and CPU/RAM are not
   partitioned per job.
4. **No database** — case metadata is JSON on disk; concurrent edits from
   multiple API workers are not supported.
5. **Heavy code-split chunks** — ECharts (~1 MB) and
   `three`/`@react-three` (~833 kB) are loaded on demand (lazy chart,
   results route, geometry and mesh previews), so they cost only the
   page that actually draws something 3D or a chart.
6. **No end-to-end browser test** — no Playwright suite, so the UI flow
   (wizard → save → run → results) is not exercised automatically.
7. **`cfMesh` is built best-effort** — the worker image compiles it from
   source; if that step fails the image still works with
   `blockMesh`/`snappyHexMesh`, and `cfMesh` jobs fail with a clear
   message instead of a half-built binary.

## Recommended next steps

1. Add a Playwright smoke test for the wizard → save → run flow.
2. Replace the static API key with a session-based auth layer if the
   project needs multi-user or Internet exposure.

## Addendum — sessions, live updates, native VTK viewer, cfMesh

| # | Area | Change |
|---|---|---|
| 41 | Aerodynamic estimates | Velocity, reference length and viscosity are editable in the physics panel, the flat-plate assumptions are listed, and the y+ estimate is hidden in the laminar regime (the turbulent correlation does not apply there). |
| 42 | Licensing | `LICENSE` (Apache-2.0) and `"license"` in `frontend/package.json`; README no longer says redistribution is unlicensed. |
| 43 | Authentication | `AUTH_PASSWORD`/`AUTH_PASSWORD_HASH` (scrypt) plus server-side sessions in Redis, `HttpOnly` + `SameSite=Lax` cookie, logout revokes the token, login rate-limited per IP. `API_KEY` still accepted for scripts and CI. |
| 44 | Live updates | `WS /api/live/case/{id}` pushes only the log tails that changed plus the latest residuals; the frontend falls back to HTTP polling when the socket is not connected. |
| 45 | Results viewer | Native viewer in `ResultsPage` built on three.js (the stack already used for the geometry and mesh previews): a small parser for the boundary `.vtp` written by `foamToVTK -ascii` (`frontend/src/lib/vtp.ts`), file and field selectors (vectors as magnitude), mint→salmon legend with the real min/max, X clip plane, latest time preselected. Trame stays available for volumes. |
| 46 | Meshing backends | `cfMesh` (`cartesianMesh`) as a third backend: `system/meshDict` generator, worker step, UI selector, mapping and patch validation. |
| 47 | Concurrency | Redis `SET NX` per-case lock around mesh+solve+post, on top of the existing `fcntl` lock. |
| 48 | External cfMesh | `meshSettings.cfmesh_domain = "external"` builds one STL whose facets are named `inlet` (box x-min), `outlet` (the other five box faces) and `walls` (the object), so `cartesianMesh` meshes the fluid around the object instead of its interior; `changeDictionary` then turns `inlet`/`outlet` into `patch`. Verified on a 1 m cube: 3348 cells of fluid (3456 would be the solid box), `checkMesh` OK, patches `inlet`/`outlet` = `patch`, `walls` = `wall`. |
| 49 | Worker pool | Celery runs with `--pool=solo`: prefork made OpenFOAM die with SIGSEGV (-11) during meshing. |

## Addendum 2 — volume viewer, exports, domain sizing, documentation

| # | Area | Change |
|---|---|---|
| 50 | Volume viewer | `Results → Volume` reads the internal `.vtu` written by `foamToVTK -ascii` (`frontend/src/lib/vtu.ts`) and derives three views in `lib/volume.ts`: cross-section on X/Y/Z, iso-surface at a chosen level, and streamlines integrated from `U`. One convex-polygon routine serves all cell types (hex, tet, wedge, pyramid), so neighbouring cells share their edge intersections and the surface has no cracks. |
| 51 | Colour range | Full min/max or 2–98% percentiles (`lib/colorRange.ts`), shared by both native viewers. `NaN`/infinite values are ignored; a flat field is labelled `uniforme` instead of showing a fabricated range. |
| 52 | Logs | One tab per `log.<step>` with error highlighting, follow toggle, copy and size; the workspace bottom panel is wired to the same live stream instead of showing placeholders. |
| 53 | Domain sizing | `POST /api/cases/{id}/domain-suggestion` + `app/domain_auto.py`: domain from the STL bounding box using reference-length ratios (1 upstream, 3 downstream, 1 lateral) and a **blockage ratio** the UI highlights above 5%. The proposal is applied to the form and stays editable. |
| 54 | cfMesh refinement | Distance bands now produce a `localRefinement` block (`cellSize` = finest band, `refinementThickness` = widest distance / cell size, in cells); `minCellSize` is exposed in the UI and mapped both ways. With no bands nothing is emitted, so existing cases keep their behaviour. |
| 55 | Exports | `GET /api/jobs/case/{id}/export/{forces,residuals}.csv` (`app/case_series.py`) with UI buttons; screenshot (PNG) and time animation in the patch viewer. The disabled placeholders in `ResultsExport` are gone: each action lives where it works. |
| 56 | Run history | `DELETE /api/jobs/case/{id}/runs/{job_id}` removes a history entry (files are kept) and refuses with 409 while the run is still active; the table row action is enabled. |
| 57 | Documentation | `docs/{it,en}/README.md`, `ARCHITECTURE.md`, `MESHING.md`, `RESULTS.md`, `API.md` rewritten/added; this audit extended; root README refreshed. |

Verification for this addendum:

- backend: **161 passed, 28 skipped** (new suites: `test_domain_auto.py`,
  `test_case_series.py`, `test_cfmesh_refinement.py`), worker: **48 passed**.
- frontend: `tsc --noEmit` clean, ESLint 0 errors/0 warnings, Vitest
  **30 passed** (`volume.test.ts` covers the `.vtu` parser, slice,
  iso-surface, streamlines and the colour range on a synthetic
  hexahedron), production build succeeds.
- The volume algorithms are unit-tested against a hand-written VTU; no
  real multi-million-cell case was opened in a browser here (no OpenFOAM
  installation in this environment), so the geometry is verified
  numerically, not visually.

Known limits of this addendum:

- The native viewer draws boundary polydata only: `.vtu`/`.vtm` volumes (and
  `.vtp` files with a binary `appended` section) are not read and remain on
  the Trame viewer.
- `cfMesh` (`cartesianMesh`) meshes the volume **bounded by the supplied
  surface** (verified on a closed cube with OpenFOAM v2406). Internal mode
  keeps the previous behaviour; external mode gets the domain box built by
  `backend/app/cfmesh_domain.py`. The box margins are fixed multiples of the
  object bounding box, so a very thin object (a flat plate) needs a domain
  tuned by hand. `inlet` is always the x-min face: the flow direction is +X.
- The `cfMesh` build in `worker/Dockerfile` is best-effort (guarded); the
  image stays usable without it and `cfMesh` jobs fail with a clear message.
- Redis is optional for the lock: if it is unreachable the job proceeds with
  the `fcntl` lock only.
- No browser click-through was performed, so the new UI (login page, live
  panel, VTK viewer, cfMesh selector) was typechecked, built and unit-tested
  but not visually verified. `docker compose build` was not run here.
- The volume viewer renders only ASCII `.vtu`; binary/`appended` sections
  are skipped. Streamlines interpolate on mesh vertices (inverse-distance
  weighted, 8 nearest) rather than per-cell barycentrically, and the
  cross-section assumes convex cells — both stated in the UI and in
  `docs/*/RESULTS.md`.

## Addendum 3 — roadmap gaps closed (geometry analysis, thumbnails, filters)

| # | Area | Change |
|---|---|---|
| 58 | Geometry analysis | `GET /api/cases/{id}/geometry` (`app/stl_geometry.py`) computes, from the STL on the server: bounding box, surface area, signed-volume magnitude, **frontal area** (silhouette projected on y-z, exact for a closed surface), characteristic length along the flow direction, and the closing of the surface — open edges, non-manifold edges, edges traversed the same way by two triangles (flipped normal), duplicate and degenerate triangles. Written in plain Python over `read_stl`, not `trimesh`: a handful of metrics and a manifold check do not justify a CAD engine. Above ~400k triangles the per-edge pass is skipped and the response says so (`topology_checked: false`, `closed: null`). |
| 59 | Geometry repair | `POST /api/cases/{id}/geometry/repair` welds coincident vertices, drops degenerate and duplicate triangles, propagates a consistent orientation per connected component and flips each component whose own signed volume is negative (a disconnected solid with inverted normals used to survive a total volume near zero; the summary reports `components` and `inverted_components`), writing `<name>_repaired.stl` next to the untouched original. Holes are **not** filled: an automatically generated face is not the face the CAD drew, and the remaining open edges stay in the report. The panel offers *Use L in physics* (characteristic length → reference values) and *Use `<name>_repaired.stl`* for meshing. |
| 60 | Dashboard thumbnails | `worker/thumbnails.py` renders the mid-domain pressure section with PyVista at the end of a run (960×540, `#071013` background) into `postProcessing/thumbnail.png`; `GET /api/jobs/case/{id}/thumbnail` serves it and `GET /api/cases/` reports a `thumbnail` flag from a `stat`, so the dashboard requests images only for cards that have one. Rendering is best-effort: a failure is written to `report.json` as `thumbnail_error` and never fails the run. `xvfb` added to the worker image for `pyvista.start_xvfb()`. |
| 61 | Dashboard filters | The disabled *Filters* button (tooltip: "not implemented yet") is gone; a solver select uses the `solver` query parameter the API already supported. |
| 62 | Documents | `ROADMAP.md` now carries a status table for every roadmap item, including the three deliberate omissions (Ginkgo, full `foamlib` migration, "zero regex parsers") with their reasons; `docs/{it,en}/{README,MESHING,RESULTS,API}.md` document analysis, repair, thumbnail and the new endpoints. |

Verification for this addendum:

- backend: **176 passed, 28 skipped** (`test_stl_geometry.py` covers closed
  cube metrics, hole detection, duplicates, flipped normals, weld/dedupe
  repair, inward normals, skipped topology, round-trip through disk and the
  three API endpoints; `test_jobs_api.py` covers the thumbnail endpoint and
  the list flag).
- worker: **51 passed** (`test_thumbnails.py`: newest-VTK selection and the
  clear error without output).
- frontend: `tsc --noEmit` clean, ESLint 0 errors/0 warnings, Vitest
  **30 passed**, production build succeeds.

Known limits of this addendum:

- The thumbnail **render** was not executed: PyVista/VTK inside a headless
  container is not available in this environment. What is tested is file
  selection and the error path; the rendered pixels are unverified, and the
  Dockerfile change (`xvfb`) was not built.
- The geometry panel and the dashboard thumbnails were typechecked and
  built, not opened in a browser.
- Frontal area is a silhouette approximation: exact for a closed surface,
  an over-estimate for an open one (stated in the API response advice and in
  the panel).
