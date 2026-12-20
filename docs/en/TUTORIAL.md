# Tutorial — external flow around a body

> 🇮🇹 [Versione italiana](../it/TUTORIAL.md) · [Manual](README.md)

Goal: simulate steady, incompressible, turbulent flow (k-ω SST) around an STL at
10 m/s, look at the pressure field and streamlines, and understand every choice
along the way. Allow ~30 minutes plus solver time.

> Screenshots use a synthetic potential-flow dataset around a sphere
> (`scripts/demo_data.py`) so that every panel is populated. Numbers you get from a
> real OpenFOAM run will differ.

## 0. Prerequisites

The stack is running (`http://localhost:8000`) and you have a **closed (watertight)
STL in metres**, centred near the origin, with the flow direction along **+X**. If
your model is in millimetres, scale it by 0.001 in your CAD first (the analysis will warn you).

## 1. Create the project

On the dashboard click **Nuovo Progetto**, give it a name, choose a **template**
(e.g. *Internal Flow* or *External Aero*) and accept the solver proposed by the
template (`simpleFoam` for steady incompressible). The template presets solver,
boundary conditions, mesh and initial run parameters, which you can review in the
following steps. The card later shows an automatic thumbnail of the pressure field.

![Dashboard](images/01-dashboard.png)

## 2. Upload and analyse the geometry

Open the project (the **Geometria** step). Drop your STL on the upload box: it appears in the
viewport immediately.

![Geometry](images/02-geometria.png)

In **Analysis and suggestions** enter the flow speed (10 m/s) and press **Analizza**.

![Analysis](images/03-geometria-analisi.png)

How to read it:

* **Superficie chiusa: no** → press **Ripara**. snappyHexMesh needs a closed surface.
* **Reynolds** (`U·L/ν`, with `L` = extent along X and `ν` of your material) tells the
  regime. Below ~5·10³ the tool suggests laminar; above, k-ω SST.
* **Prima cella y⁺=1 / 30** — height of the first cell for a target y⁺ with a
  flat-plate skin-friction estimate (`Cf = 0.026·Re^(-1/7)`). Use y⁺≈1 when you
  resolve the boundary layer (k-ω SST with layers), y⁺≈30 with wall functions.
* **Bloccaggio** — frontal area / domain cross-section. Above 5 % walls distort forces.

Press **Applica suggerimenti**: domain size (3 L upstream, 6 L downstream, wide sides),
base cell size, surface refinement level, first-layer thickness, turbulence model and
**`locationInMesh`** are filled in.

## 3. Mesh

Switch to **Mesh**, choose **snappyHexMesh**. Check the viewport: the wireframe box is the
domain and the **green dot** is the seed point.

> **Rule:** the green dot must be in the fluid, outside the body. If it is inside the
> solid you get a mesh with 0 cells. The suggestion is always placed in a corner of the
> domain, which is outside the geometry's bounding box by construction.

Adjust refinement if needed (more *surface refinement* = finer cells on the body;
*boundary layers* adds prism layers). For a two-dimensional case choose **blockMesh** and then
**2D**: the mesh has one cell layer along z and `front`/`back` patches of type `empty`. 2D is not
available with snappyHexMesh or cfMesh, which do not create those patches. Press **Genera Mesh**. When finished the viewport
shows the mesh, and **Qualità Mesh** reports cells, non-orthogonality, skewness and
aspect ratio. A red box means the mesh is unusable — read the reason before going on.

![Mesh](images/04-mesh.png)

## 4. Physics

**Fisica**: steady · incompressible · isothermal · k-ω SST · material *air*. For a heated
body choose *Heat Transfer*: the suggested solver becomes `buoyantSimpleFoam` (buoyant
solvers accept Air only in this version). `interFoam` exists in the backend but is not
yet selectable from the UI.

![Physics](images/05-fisica.png)

## 5. Boundary conditions

**Condizioni al contorno** lists the patches that exist in the mesh: `inlet`, `outlet`,
`walls` (domain sides) and your body (named after the STL file). Typical choice: inlet =
velocity inlet 10 m/s, outlet = pressure outlet 0, walls = slip/symmetry, body = no-slip wall.
A patch that does not exist is rejected with the list of valid ones.

![Boundary conditions](images/06-condizioni-contorno.png)

## 6. Run

**Simulazione**: check *Velocità ingresso* (10 m/s), *Iterazioni* (e.g. 1000 for a first
look), and keep *Riparti da zero* on. Press **Avvia**.

![Run](images/07-simulazione.png)

* The chart shows **initial** residuals per field. A steady run is converging when they
  fall by 3–4 orders of magnitude and flatten.
* **Annulla** stops the whole process group (solver and MPI ranks) cleanly.
* While a job is running the case is **locked**: a second *Avvia* answers
  “Simulazione già in corso” instead of corrupting the case.

## 7. Results

Open **Risultati**. The pressure on a mid-plane appears; enable **Linee di flusso**
for streamlines and **Clip** to cut into the volume.

![Streamlines](images/09-risultati-streamlines.png)
![Clip](images/10-risultati-clip.png)

The **Forze e coefficienti** panel at the top of the page shows Cd, Cl and Cm over time, the centre
of pressure and the balance (residual moment about the centre of pressure). Wrong references mean
wrong coefficients: check speed, area, density and chord before you read the numbers.

Tips: switch the *field* to `U` for speed; use *Range manuale* to compare two runs with
identical colour scales; **Screenshot PNG** saves the current view; **Residui (CSV)** exports
the convergence history. In the run history you can **compare two runs** (residuals and
forces side by side) and download the case **PDF report**.

## 8. Inspect and edit the dictionaries

![File](images/11-file.png)

**File** lists everything the generator wrote (`system/controlDict`, `fvSchemes`,
`fvSolution`, `snappyHexMeshDict`, …). You can edit and save a file. Remember: saving the
configuration again from Mesh/Physics regenerates the dictionaries and overwrites manual edits.

## Common first-time problems

| Problem | Fix |
|---|---|
| Mesh with 0 cells | Move the seed to free fluid (apply the suggestion). |
| Geometry vanishes | Open surface → **Ripara**; check units. |
| Solver diverges at iteration 1–10 | Reduce non-orthogonality (finer base mesh), check inlet values, use a first-order scheme first. |
| Nothing in Results | The run failed before `foamToVTK`; read the log in *Simulazione*. |

See the [manual](README.md#troubleshooting) for the full table.
