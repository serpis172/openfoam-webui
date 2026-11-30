# Results and visualisation

`foamToVTK -ascii` is run by the worker after meshing and after a
simulation. It writes one directory per saved time:

```
VTK/
└── <case>_<time>/
    ├── internal.vtu            internal field (volumes)
    └── boundary/
        ├── inlet.vtp
        ├── outlet.vtp
        └── walls.vtp           one file per boundary patch
```

All files are **ASCII**: the parsers in `frontend/src/lib/` read only
ASCII `DataArray`s. Binary or `appended` sections are skipped on purpose
rather than producing garbage numbers.

The **Results** page has three views, selected above the viewer.

## 1. Surfaces (patch)

Reads `.vtp` (VTK XML PolyData) with `frontend/src/lib/vtp.ts`.

- **File** — every patch, all times; the most recent time is preselected
  (`VTK/<case>_<time>/…`), because t=0 is usually a flat initial field.
- **Field** — any array in `PointData`. Vectors (`U`) are shown as their
  magnitude, which is what a post-processor colours.
- **Colour range** — *full* (min/max) or *2–98%* percentiles.
- **Clip plane** — along X, with a slider.
- **Screenshot** — saves a PNG of the current scene (the renderer uses
  `preserveDrawingBuffer`, otherwise the buffer would already be empty
  when the button is clicked).
- **Animation** — cycles through the saved times of the open patch
  (400 ms per frame). It is disabled when the case has a single time;
  lower `write_interval` or raise `end_time` in the physics step to get
  more frames.

Camera framing is automatic and proportional to the bounding box, so a
closed `walls` patch does not put the camera inside the object.

## 2. Volume

Reads `.vtu` (VTK XML UnstructuredGrid) with `frontend/src/lib/vtu.ts`
and derives geometry in `frontend/src/lib/volume.ts`. A volume cannot be
drawn as-is: it needs a surface, and the viewer offers the three standard
ones.

| Mode | What it computes | Controls |
|---|---|---|
| **Cross-section** | intersection of the mesh with a plane | axis X/Y/Z, position slider |
| **Iso-surface** | the surface where the field equals a value | level slider over the colour range |
| **Streamlines** | integral curves of `U` | number of seeds on the inlet face |

### How the geometry is built

Everything is one operation: intersect a cell with a linear scalar
field. A cell (hexahedron, tetrahedron, wedge, pyramid) is convex and the
field is interpolated linearly on its vertices, so both a plane cut and
an iso-surface produce a **convex polygon** whose vertices lie on the
cell edges. The code collects the edge intersections, orders them by
angle around the centroid and triangulates as a fan.

Two neighbouring cells compute the same intersection point on their
shared edge (same interpolation), so the derived surface has no cracks
between cells — which a per-cell marching-cubes table would not
guarantee for mixed cell types.

Streamlines use a midpoint (RK2) integration with a step of
`bbox diagonal / 400`, seeded on a grid on the inlet face (x-min, the
same face the `inlet` patch uses). The velocity at an arbitrary point is
the inverse-distance weighted average of the 8 nearest mesh vertices;
seeds and integration stop when leaving the domain or when the velocity
vanishes.

### Approximations (stated, not hidden)

- Field values inside a cell are **linear**; a coarse mesh shows faceted
  iso-surfaces.
- Streamline interpolation is vertex-based, not per-cell barycentric. It
  is accurate inside a refined region and cheap on large meshes; it is
  not a substitute for a solver-side stream function.
- The cross-section assumes convex cells (true for the cell types
  written by `foamToVTK`; a polyhedron type is skipped).
- The viewer reports how many vertices it drew; an empty scene means the
  plane is outside the mesh or the iso level does not cross the field.

### Performance

Parsing is line/regex based instead of DOM based, specifically so a
`.vtu` with a few million cells does not build an XML tree of numbers.
Even so, everything runs in the main thread on the client: a very large
case will pause for seconds. For multi-million-cell volumes use the Trame
viewer, or export VTK at a coarser time subset.

## 3. Trame

`viz/` runs a trame + PyVista server with the case volume mounted
read-only. It is embedded in the page (same protocol as the page, so no
mixed content) or opened full screen; the URL is
`<protocol>//<host>:${VIZ_PORT}` unless `VITE_VIZ_URL` is set at build
time. One trame process means all browser tabs share the loaded case and
camera state.

## Colour range

Both native viewers use one palette (mint → neutral → salmon) and one
control:

- **full** — the real minimum and maximum of the field;
- **2–98%** — the 2nd and 98th percentiles (`lib/colorRange.ts`).

The percentile mode exists because RANS fields almost always contain a
single out-of-scale cell (a wall value, a stagnation point). With the
full range the rest of the map collapses to one colour. A flat field
shows as `uniforme` in the legend instead of a fake range, and `NaN` /
infinite values are ignored when computing either range.

## Dashboard thumbnail

At the end of a complete run the worker renders a pressure-field section
with PyVista (`worker/thumbnails.py`) and saves it to
`postProcessing/thumbnail.png` (960×540, viewport background `#071013`).
The dashboard shows it instead of the placeholder cube when the file
exists; the image is fetched through `axios` because the endpoint needs
authentication and a bare `<img src>` would not send the API key.

Rendering is **best-effort**: in a container without a display it can
fail (missing `xvfb`, OpenGL driver, no fields). The job still succeeds
and the reason is written to `report.json` as `thumbnail_error`. The
file is never rendered on demand by the web server: a dashboard with
many cases starts no rendering at all.

## Exports

| Export | Where | Format |
|---|---|---|
| Forces and moments | Results → *Forze e momenti (CSV)* | `time,fx,fy,fz,mx,my,mz` |
| Residuals | Results → *Residui (CSV)* | `sample,<fields…>` |
| Whole case | Results → *Scarica Tutto (ZIP)* | ZIP of the case directory |

Forces come from the `forces` function object
(`postProcessing/forces/<startTime>/forces.dat`); the three contributions
per direction (pressure, viscous, porous) are summed, which is the total
force on the patch. Residuals come from `postProcessing/residuals.json`
written by the worker. A field with fewer samples leaves the remaining
cells empty rather than repeating its last value.

## Data on disk

```
postProcessing/
├── mesh_report.json    cells, points, faces, quality metrics, preview stats
├── residuals.json      {field: [final residual per sample]}
├── report.json         checkMesh summary after a full run
├── mesh_preview.glb    single-file glTF used by the mesh preview
├── thumbnail.png       PNG run preview for the dashboard
└── forces/<t>/forces.dat
```

The mesh preview (`worker/mesh_export.py`) extracts the boundary surface
with PyVista, triangulates it, decimates above 300 000 triangles and
exports a self-contained `.glb`.
