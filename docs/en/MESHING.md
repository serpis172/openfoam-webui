# Meshing guide

Three backends, one job pipeline: the API writes the dictionaries, the
worker runs the mesher, `checkMesh` validates the result, and the run is
blocked if the mesh is unusable. This page explains what each mesher
produces, how patches are named, and how the settings map to OpenFOAM
syntax.

## Choosing a mesher

| Mesher | Best for | Needs an STL | Patch names |
|---|---|---|---|
| `blockMesh` | simple boxes, ducts, quick physics tests | no | `inlet`, `outlet`, `walls` |
| `snappyHexMesh` | clean STL of an object, local refinement, boundary layers | yes | the three above + the STL file name (without extension) |
| `cfMesh` (`cartesianMesh`) | "dirty" industrial STL, fast cartesian meshes | yes | *internal*: the three above + STL stem; *external*: `inlet`, `outlet`, `walls` only |

The patch list is not cosmetic: the boundary-condition model requires one
entry per mesh patch and rejects entries for patches that will not exist.
The frontend mirrors the same list (`frontend/src/lib/patchBoundaries.ts`)
so the BC panel stays valid while the mesher changes.

## blockMesh

`system/blockMeshDict` is generated from *Domain → Min/Max* and *cells*
(or from the *Base cell size* slider, which derives the counts). One
block, uniform grading, three patches:

- `inlet` — x-min face;
- `outlet` — x-max face;
- `walls` — the remaining four faces.

Flow direction is **+X** throughout the application.

## snappyHexMesh

Pipeline: `blockMesh` (background) → `snappyHexMesh -overwrite` →
`checkMesh`.

| UI setting | Dictionary entry |
|---|---|
| STL selected in Geometry | `geometry/<file>.stl { type triSurfaceMesh; name <stem>; }` |
| Surface refinement | `refinementSurfaces/<stem> { level (n n); }` |
| Distance bands | `refinementRegions/geometry { mode distance; levels ((d l) ...); }` |
| Refinement regions (boxes) | `geometry/<name> { type searchableBox; }` + `refinementRegions/<name> { mode inside; levels ((1e15 l)); }` |
| Boundary layers | `addLayersControls/layers/<stem> { nSurfaceLayers n; }` |
| First layer thickness / growth | `addLayersControls` (`finalLayerThickness`, `expansionRatio`) |
| Point in mesh | `castellatedMeshControls/locationInMesh` |

Notes:

- The surface patch takes the **STL file stem** as its name
  (`geometry.v2.final.stl` → `geometry.v2.final`), the same value the
  model uses for boundary validation.
- `locationInMesh` must be inside the fluid and outside the solid. The
  default is a domain corner, because `(0,0,0)` is usually inside the
  object and produces a zero-cell mesh.
- Distance bands are sorted and de-duplicated by the model; snappyHexMesh
  requires increasing distances.
- Feature snapping (`features ( )`) is deliberately not generated: no
  `.eMesh` is extracted, so the list stays empty instead of referencing
  files that do not exist.

## cfMesh (cartesianMesh)

`system/meshDict` is generated with absolute sizes, because cfMesh works
with lengths, not cell counts per direction:

```text
surfaceFile        "constant/triSurface/<surface>"
maxCellSize        <base cell size>          (UI: Dimensione Cella Base)
boundaryCellSize   maxCellSize / 2^surface_refinement
minCellSize        explicit, or derived and capped to boundaryCellSize
boundaryLayers     { nLayers; thicknessRatio; maxFirstLayerThickness; }
localRefinement    { "<surface>" { cellSize; refinementThickness; } }
objectRefinements  { <box> { type box; min; max; cellSize; } }
surfaceFeatureExtraction { "<surface>" { featureAngle 30; } }
```

- `surfaceFile` is relative to the case root; cfMesh does not search
  `constant/triSurface` on its own (without the prefix it fails with
  `No such file <case>/<file>.stl`).
- **Local refinement** is emitted only when distance bands are defined.
  cfMesh accepts *one* graded band per surface (`cellSize` +
  `refinementThickness`, the thickness in cells), while snappyHexMesh
  takes a list. The generator therefore uses the finest band as
  `cellSize` and the widest distance as the thickness:
  `refinementThickness = max_distance / cellSize`. The transition to
  `maxCellSize` is left to cfMesh's growth. With no bands, only
  `boundaryCellSize` refines near the wall — behaviour is unchanged for
  existing cases.
- `minCellSize` is exposed in the UI; if it is larger than
  `boundaryCellSize` cfMesh rejects the dictionary, so the generator
  caps it. Empty means "derive from the surface refinement".
- `objectRefinements` volumes use `cellSize = maxCellSize / 2^level`.

### Internal vs external

`cartesianMesh` always meshes the volume **bounded** by the supplied
surface:

- `cfmesh_domain = "internal"` — the STL encloses the volume to mesh
  (a duct, a valve, a plenum). The object patch is the STL stem.
- `cfmesh_domain = "external"` — the fluid *around* the object. The
  backend builds a second STL, `constant/triSurface/<stem>_domain.stl`,
  from the domain box and the object: three solids named `inlet`
  (x-min face), `outlet` (the other five faces) and `walls` (the object
  geometry copied from the uploaded STL). cfMesh groups faces by solid
  name, so the case comes out of meshing with the patches that the
  default boundary conditions already name.

The worker then runs `changeDictionary` (only for the external domain),
because cfMesh marks every patch as `wall`: without it, wall functions
and `wallDist` would treat the tunnel inlet/outlet as walls and distort
the k-ω SST wall distance.

The derived STL is rebuilt every time the configuration is saved, so
changing the geometry or the domain updates what cfMesh actually reads.
It is a derivative, not user data: the worker refuses to start if it is
missing rather than meshing a stale surface.

Verified against ESI OpenFOAM v2406 on a 1 m cube: 3348 cells of fluid
(3456 would be the solid cube), `checkMesh` → `Mesh OK.`, patches
`inlet`/`outlet` of type `patch`, `walls` of type `wall`.

## Geometry analysis

Before meshing, a case can analyse its STL on the server
(`GET /api/cases/{id}/geometry`, panel *Geometry → Geometry analysis*).
The computation lives on the server because that is where the file is:
after a reload the browser no longer has the uploaded bytes.

| Metric | How it is computed |
|---|---|
| Bounding box, size | triangle vertices, not the normals |
| Surface area | sum of triangle areas |
| Volume | signed tetrahedron volumes about the origin; the sign also tells whether normals point outward |
| **Frontal area** | silhouette projected on the y-z plane: half the sum of the absolute projections. Exact for a closed surface, an over-estimate for an open one |
| **Characteristic length** | extent in x (flow direction); when that is zero (a plate normal to the flow) the mean of the other two |
| Closing | edges with a single triangle (holes), with more than two (non-manifold), two triangles traversing an edge the same way (flipped normal), duplicate or degenerate triangles |

The characteristic length is what the Reynolds number in Physics needs:
*Use L in physics* writes it into the reference values, no hand-copying
from the CAD.

### Repair

*Repair geometry* (`POST /api/cases/{id}/geometry/repair`) writes
`<name>_repaired.stl` next to the original, which is **left untouched**:

- welds coincident vertices (an STL duplicates vertices per triangle, so
without welding every edge would look open);
- drops degenerate (zero-area) and duplicate triangles;
- propagates a consistent orientation across adjacent triangles and orients
**each connected component** by its own volume: an STL holding several
disconnected solids (wing and fuselage, wheels) no longer leaves every
solid after the first as it arrived. The summary reports `components` and
`inverted_components`;
- **does not fill holes**: filling them automatically on an unknown CAD
creates faces nobody drew. Open edges that remain are reported and the
model must be closed in the CAD.

Above ~400,000 triangles the per-edge check is skipped to save memory (a
dictionary per edge costs more than the file): bbox, areas, volume and
frontal area are still computed, and the response has
`topology_checked: false` with `closed: null`.

## Domain sizing

Two ways:

1. **Manual** — type Min/Max and the cell counts.
2. **From model** — *Domain → Compute from model* posts to
   `POST /api/cases/{id}/domain-suggestion`; the backend reads the STL
   bounding box (`backend/app/domain_auto.py`) and returns a proposal.

The automatic rule uses the streamwise extent as the reference length
`L` (for an object with no x extent, the mean of the other two spans):

| Direction | Extent |
|---|---|
| upstream | `bounds_min.x − upstream · L`, default 1 |
| downstream | `bounds_max.x + downstream · L`, default 3 |
| lateral (y, z) | centred on the object, at least half the object plus `ratio · L` |

Also returned:

- `reference_length` — the `L` used;
- `cells` — from the requested cell size (the UI sends the *Base cell
  size* slider), so the proposal matches what the user was already
  looking at;
- `blockage_ratio` — frontal area of the object divided by the frontal
  area of the domain. Above ~5% the result starts depending on the
  boundaries; the UI highlights it in amber.

The proposal is a suggestion: it is applied to the form and can be
edited before saving.

## Quality gate

After `checkMesh`, `postProcessing/mesh_report.json` is written and the
worker validates it (`worker/mesh_validation.py`):

| Condition | Effect |
|---|---|
| 0 cells or 0 points | **invalid** — the geometry does not intersect the domain |
| inverted cells (if reported) | **invalid** — wrong normals or self-intersecting surface |
| max skewness > 0.95 | **invalid** |
| max non-orthogonality > 85° | **invalid** |
| skewness > 0.85 | warning |
| non-orthogonality > 65° | warning |
| aspect ratio > 1000 | warning (normal for boundary layers) |
| cells < 1 000 or > 50 000 000 | warning |

An invalid mesh stops a full run **before** `decomposePar`/solver, with
the reason shown in the UI. A mesh-only job still completes so the reason
can be read (and the preview is skipped, since it would be misleading).
`checkMesh` does not report inverted-cell counts by itself, so that
specific check only fires when the metric is present.

## Troubleshooting

| Message | Meaning |
|---|---|
| `system/blockMeshDict mancante` | the case has no generated dictionaries: save the configuration again |
| `File STL ... non trovato in constant/triSurface` | the selected geometry is gone: upload it again and press **Use** |
| `Dominio cfMesh ... mancante` | external cfMesh selected but the domain STL was not built: save the configuration again |
| `Mesh has zero cells` | `locationInMesh` inside the solid, or the domain does not contain the object |
| `Step cartesianMesh fallito con codice 1` | read the log tail shown in the error; typical causes are a `minCellSize` above `boundaryCellSize` or a surface with no closed volume |
| `Step snappyHexMesh fallito ...` | usually `locationInMesh` or a non-watertight STL; `checkMesh`-style warnings are in `log.snappyHexMesh` |
