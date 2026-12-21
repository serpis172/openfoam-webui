# Tutorial — external flow around a body

> 🇮🇹 [Versione italiana](../it/TUTORIAL.md) · [Manual](README.md) · [Architecture](ARCHITECTURE.md) · [API](API.md) · [Deploy](DEPLOY.md)

Goal: simulate steady, incompressible, turbulent flow (k-ω SST) around an STL
body at 10 m/s, look at the pressure field and streamlines, and understand
every choice along the way. Time: about 30 minutes plus solver time.

> The screenshots and numbers in this tutorial come from a demo case with a
> synthetic potential-flow dataset around a sphere (`scripts/demo_data.py` and
> the same geometry used for the documentation). They are not a real OpenFOAM
> run: a real simulation will give different numbers.

The interface is available in Italian and English (IT/EN selector in the top
bar). This tutorial uses the English interface labels; the Italian version uses
the equivalent names (e.g. **Analyze** → **Analizza**, **Generate Mesh** →
**Genera Mesh**).

```mermaid
flowchart LR
  P["1 Project<br/>template"] --> G["2 Geometry<br/>upload + analysis"]
  G --> M["3 Mesh<br/>snappyHexMesh"]
  M --> F["4 Physics<br/>k-ω SST"]
  F --> B["5 Boundary conditions<br/>patches"]
  B --> S["6 Simulation<br/>Start"]
  S --> R["7 Results<br/>forces + streamlines"]
  R --> D["8 Files<br/>dictionaries"]
```

## 0. Prerequisites

The stack is running (`http://localhost:8000`) and you have a **closed
(watertight) STL in metres**, centred near the origin, with the flow direction
along **+X**. If your model is in millimetres, scale it by 0.001 in your CAD
first, or use **Scale geometry** in **Geometry** (the analysis warns about
suspicious units).

## 1. Create the project

After signing in (if `AUTH_PASSWORD` is set) open the Dashboard and press
**New Project**: enter a name, an optional description and pick a **Template**
(*Internal Flow*, *External Aerodynamics*, *Pipe Flow*, *Heat Transfer*,
*Transient Flow* or *Custom*). **External Aerodynamics** works for this
tutorial: the template presets the solver (`simpleFoam`), boundary conditions,
mesh and initial run parameters, which you can review in the following steps.
The project card later shows an automatic thumbnail of the pressure field.

![Dashboard](../images/en/01-dashboard.png)

The **Projects** page lists projects with search (debounced), filters and a
grid/list view.

![Projects](../images/en/02-progetti.png)

## 2. Upload and analyse the geometry

Open the project: the workspace has the step tree on the left, the 3D viewport
in the centre and the properties panel on the right. In the **Geometry** step
drop your STL on the **Upload geometry** area: it appears in the viewport
immediately. For this tutorial upload `examples/cubo.stl` or a closed sphere.

You can hover faces to create **named patch selections**; they stay in the
project state.

In **Analysis and suggestions** enter the **flow velocity along +X** (10 m/s)
and press **Analyze**.

![Geometry](../images/en/03-geometria.png)

How to read the result:

* **No issues found in the geometry** (or the warnings: open surface, inverted
  normals, millimetre units).
* **Watertight surface: yes/no** → if open, press **Repair**: it closes small
  holes, realigns normals and keeps the original in
  `constant/triSurface/.original/`. snappyHexMesh needs a closed surface.
* **Reynolds** (`U·L/ν`, with `L` = extent along X and `ν` of your material)
  tells the regime. Below ~5·10³ the tool suggests laminar; above, k-ω SST.
* **First cell y⁺=1 / 30** — height of the first cell for a target y⁺ with a
  flat-plate skin-friction estimate (`Cf = 0.026·Re^(-1/7)`). Use y⁺≈1 when
  you resolve the boundary layer (k-ω SST with layers), y⁺≈30 with wall
  functions.
* **Domain blockage** — frontal area / domain cross-section. Above 5 % walls
  distort forces.

Press **Apply suggestions to mesh and physics**: domain size (3 L upstream,
6 L downstream, wide sides), base cell size, surface refinement level,
first-layer thickness, turbulence model and **`locationInMesh`** are filled
in. Domain bounds are integers (min rounded down, max rounded up); numeric
fields accept at most 3 decimals (comma or dot, e.g. `2,435`).

If the model is rotated or offset, use **Rotate and move geometry** (rotation
in degrees around the centre, translation in metres) or **Scale geometry**: the
original stays in `.original/` and the fields reset after applying.

## 3. Mesh

Switch to **Mesh** (or press **Next**) and choose **snappyHexMesh**. Check the
viewport: the wireframe box is the domain and the **green dot** is the seed
point (`locationInMesh`).

> **Rule:** the green dot must be in the fluid, outside the body. If it is
> inside the solid you get a mesh with 0 cells. The suggestion is always placed
> in a corner of the domain, which is outside the geometry's bounding box by
> construction.

The domain is organised by axis (X, Y, Z) with **Min** and **Max** side by
side. Adjust **surface refinement**, **volume refinement** and **boundary
layers** if needed (more refinement = finer cells on the body; layers add prism
layers). For a two-dimensional case choose **blockMesh** and then **2D**: the
mesh has one cell layer along z and `front`/`back` patches of type `empty`.
**2D** and **wedge** are not available with snappyHexMesh or cfMesh, which do
not create those patches.

Press **Generate Mesh**. When finished the viewport shows the mesh, and **Mesh
quality** reports cells, non-orthogonality, skewness and aspect ratio. A red
box means the mesh is unusable — read the reason before going on. If you switch
step or reload the page, the progress bar stays on Mesh and shows the live log
tail; if the worker is offline a warning appears.

![Mesh](../images/en/04-mesh.png)

## 4. Physics

**Physics**: steady · incompressible · isothermal · k-ω SST · material *air*.
The **recommended solver** is `simpleFoam`. For a heated body choose **Heat
Transfer**: the solver becomes `buoyantSimpleFoam` (buoyant solvers accept Air
only in this version). For free-surface flow enable **Multiphase (interFoam)**
under **Two-phase flow**: the second-phase parameters appear (`rho2`, `nu2`,
surface tension, initial fraction).

![Physics](../images/en/05-fisica.png)

## 5. Boundary conditions

**Boundary conditions** lists the patches that exist in the mesh: `inlet`,
`outlet`, `walls` (domain sides) and your body (named after the STL file).
Typical choice: inlet = velocity inlet 10 m/s, outlet = pressure outlet 0,
walls = slip/symmetry, body = no-slip wall. A patch that does not exist is
rejected with the list of valid ones.

The **Case patches** chips show every patch: hovering a chip or a table row
highlights the matching faces in the viewport; clicking opens the dialog
prefilled with patch, type and default velocity/pressure. The `cyclic` type is
not offered by the editor because it needs `neighbourPatch`.

![Boundary conditions](../images/en/06-condizioni-contorno.png)

## 6. Run

**Simulation**: check **Inlet velocity (m/s)** (10 m/s), **Iterations** (e.g.
1000 for a first look), **Write every (iter.)**, **Time step Δt** and keep
*Start from scratch* on. Press **Start**.

![Simulation](../images/en/07-simulazione.png)

* The chart shows **initial** residuals per field. A steady run is converging
  when they fall by 3–4 orders of magnitude and flatten.
* **Cancel** stops the whole process group (solver and MPI ranks) cleanly.
* While a job is running the case is **locked**: a second **Start** answers
  "Simulation already running" (**409**) instead of corrupting the case.
* The run history below the forces panel lists finished runs with status,
  cores, date and duration.

![Initial residuals](../images/en/07b-simulazione-residui.png)

## 7. Results

Open **Results**. The pressure on a mid-plane appears; enable **Streamlines**
for the flow lines, **Slice plane** to move the plane and **Clip** to cut into
the volume. Pick the field from **Field** (e.g. `U` for speed), with
adjustable **Colormap** and **Manual range**.

![Results](../images/en/08-risultati.png)

The **Forces and coefficients** panel at the top of the page shows Cd, Cl and
Cm over time, the centre of pressure and the balance (residual moment about
the centre of pressure). Initial references come from the case and the STL
geometry (velocity, frontal area, material density, chord); wrong references
mean wrong coefficients: check speed, area, density and chord before reading
the numbers.

Tips: **PNG screenshot** saves the current view; **Export** downloads **forces**
and **residuals** CSV files. In the run history you can **compare two runs**
(residuals and forces side by side) and download the case **PDF report**.

## 8. Inspect and edit the dictionaries

![Files](../images/en/09-file.png)

**Files** lists everything the generator wrote (`system/controlDict`,
`fvSchemes`, `fvSolution`, `snappyHexMeshDict`, …), with filter and paging.
You can edit and save a file. Remember: saving the configuration again from
Mesh/Physics regenerates the dictionaries and overwrites manual edits.
**Download all (ZIP)** exports the case without `VTK/`, `processor*/` and
thumbnails.

## Common first-time problems

| Problem | Fix |
|---|---|
| Mesh with 0 cells | Move the seed to free fluid (apply the suggestion). |
| Geometry vanishes | Open surface → **Repair**; check units. |
| Upload rejected | Extension outside `ALLOWED_GEOMETRY_EXTENSIONS` (default `.stl,.obj,.vtk,.vtp`). |
| Solver diverges at iteration 1–10 | Reduce non-orthogonality (finer base mesh), check inlet values, use a first-order scheme first. |
| Nothing in Results | The run failed before `foamToVTK`; read the log in *Simulation*. |
| No force samples | The `forces` function object is missing or did not run. |

See the [manual](README.md#troubleshooting) for the full table.
