"""Elaborazione server-side dei risultati VTK (ROADMAP 4).

Perche' server-side e non vtk.js nel browser: vtk.js non ha un reader per
vtkUnstructuredGrid, che e' il formato di ``internal.vtu`` prodotto da
foamToVTK (verificato nell'indice dei reader XML di @kitware/vtk.js: solo
PolyData e ImageData). Un .vtu non si puo' quindi aprire nel browser senza
conversione. Qui PyVista legge il volume (con cache), calcola superficie,
piani di taglio, clip, linee di flusso e isosuperfici, e invia al client
SOLO la geometria risultante (poche centinaia di migliaia di triangoli) in
un formato binario compatto che three.js disegna senza altre dipendenze.
Non serve alcun container separato (il vecchio ``viz`` con trame).

Formato binario "OFB1": magic(4) | header_len uint32 LE | header JSON
(padded a 4 byte) | buffer. Il JSON descrive i buffer (offset, tipo,
componenti) e i range dei campi.
"""
from __future__ import annotations

import json
import re
import struct
import threading
from pathlib import Path

import numpy as np
import pyvista as pv

MAGIC = b"OFB1"
MAX_TRIANGLES = 400_000
MAX_SEEDS = 900
MESH_SUFFIXES = {".vtu", ".vtk"}


class ResultsError(ValueError):
    """Errore di input/dati mostrabile all'utente (HTTP 422/404)."""


def _time_of(path: Path) -> float:
    for part in reversed(path.parts):
        m = re.search(r"(?:^|_)(\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)(?:\.vt\w+)?$", part)
        if m:
            return float(m.group(1))
    return 0.0


def internal_mesh_files(case_dir: Path) -> list[Path]:
    """File VTK del volume interno, ordinati per tempo.

    foamToVTK scrive formati diversi a seconda di versione/opzioni: XML
    (``internal.vtu`` + ``boundary/*.vtp``) oppure legacy
    (``VTK/<caso>_<t>.vtk`` + una cartella per patch). Si preferiscono i file
    chiamati ``internal*``; in loro assenza quelli direttamente in ``VTK/``
    (il legacy), mai quelli delle cartelle di patch."""
    vtk_dir = case_dir / "VTK"
    files = [
        p for p in vtk_dir.glob("**/*")
        if p.is_file() and p.suffix in MESH_SUFFIXES
        and "boundary" not in p.parts and "allPatches" not in p.name
    ]
    internal = [p for p in files if "internal" in p.name.lower()]
    chosen = internal or [p for p in files if p.parent == vtk_dir] or files
    return sorted(chosen, key=_time_of)


def list_times(case_dir: Path) -> list[dict]:
    files = internal_mesh_files(case_dir)
    return [{"index": i, "time": _time_of(p), "file": p.relative_to(case_dir).as_posix()}
            for i, p in enumerate(files)]


# Una sola mesh in cache: un volume da milioni di celle occupa centinaia di
# MB, e con 3 voci la API (nessun limite di memoria nel compose prima di
# questo) poteva essere uccisa dall'OOM mentre si sfogliavano i risultati.
CACHE_MAXSIZE = 1
_CACHE: dict[tuple[str, float, int], pv.DataSet] = {}
# Gli endpoint dei risultati sono ``def`` (sync): FastAPI li esegue nel
# threadpool, quindi due richieste possono leggere lo stesso file insieme.
# Con ``lru_cache`` non c'era nessun lock attorno alla lettura e nessun modo
# di liberare la mesh se non aspettando una chiave diversa; qui la cache e'
# esplicita, serializzata e svuotabile.
_CACHE_LOCK = threading.Lock()


def clear_cache() -> None:
    """Libera la mesh in memoria (usato dai test e dopo un nuovo foamToVTK)."""
    with _CACHE_LOCK:
        _CACHE.clear()


def cache_info() -> dict:
    with _CACHE_LOCK:
        return {"size": len(_CACHE), "maxsize": CACHE_MAXSIZE}


def _read_cached(path: str, mtime: float, size: int) -> pv.DataSet:
    # mtime *e* dimensione nella chiave: foamToVTK riscrive lo stesso nome e
    # su filesystem con timestamp grossolani il solo mtime poteva non cambiare.
    key = (path, mtime, size)
    with _CACHE_LOCK:
        cached = _CACHE.get(key)
    if cached is not None:
        return cached

    # lettura fuori dal lock: e' la parte lenta e non deve bloccare gli altri
    # endpoint. Due richieste sullo stesso file possono duplicare il lavoro
    # una volta sola, ma non si pestano i piedi.
    loaded = pv.read(path)
    mesh = loaded.combine() if isinstance(loaded, pv.MultiBlock) else loaded
    # i campi OpenFOAM sono per cella: i filtri (contour, streamlines,
    # colorazione liscia) vogliono dati ai punti. pass_cell_data=False
    # perche' qui si legge solo point_data (field_info, _scalar, encode):
    # tenere anche gli array di cella raddoppiava la memoria per nulla.
    if mesh.n_cells and mesh.cell_data.keys():
        mesh = mesh.cell_data_to_point_data(pass_cell_data=False)

    with _CACHE_LOCK:
        _CACHE.clear()  # maxsize=1: una sola mesh alla volta
        _CACHE[key] = mesh
    return mesh


def load_mesh(case_dir: Path, time_index: int | None) -> tuple[pv.DataSet, dict]:
    times = list_times(case_dir)
    if not times:
        raise ResultsError("Nessun risultato VTK: esegui prima la simulazione")
    idx = len(times) - 1 if time_index is None else time_index
    if not 0 <= idx < len(times):
        raise ResultsError(f"time fuori range (0-{len(times) - 1})")
    entry = times[idx]
    path = case_dir / entry["file"]
    stat = path.stat()
    return _read_cached(str(path), stat.st_mtime, stat.st_size), entry


def field_info(mesh: pv.DataSet) -> list[dict]:
    out = []
    for name in mesh.point_data.keys():
        arr = np.asarray(mesh.point_data[name])
        if arr.ndim == 1 or (arr.ndim == 2 and arr.shape[1] in (1, 3)):
            vals = arr if arr.ndim == 1 else np.linalg.norm(arr, axis=1) if arr.shape[1] == 3 else arr[:, 0]
            out.append({"name": name, "type": "vector" if arr.ndim == 2 and arr.shape[1] == 3 else "scalar",
                        "min": float(np.nanmin(vals)), "max": float(np.nanmax(vals))})
    return out


def _scalar(mesh: pv.DataSet, field: str | None) -> tuple[str | None, np.ndarray | None]:
    if not field:
        return None, None
    if field not in mesh.point_data:
        raise ResultsError(f"Campo {field!r} non presente")
    arr = np.asarray(mesh.point_data[field], dtype=np.float32)
    return field, (np.linalg.norm(arr, axis=1) if arr.ndim == 2 else arr)


def _decimate(surface: pv.PolyData) -> pv.PolyData:
    if surface.n_cells > MAX_TRIANGLES:
        surface = surface.decimate(1.0 - MAX_TRIANGLES / surface.n_cells)
    return surface


def surface_of(mesh: pv.DataSet) -> pv.PolyData:
    return _decimate(mesh.extract_surface().triangulate())


def slice_of(mesh: pv.DataSet, normal: str, position: float) -> pv.PolyData:
    axis = _axis(normal)
    lo, hi = mesh.bounds[2 * axis], mesh.bounds[2 * axis + 1]
    origin = list(mesh.center)
    origin[axis] = lo + float(np.clip(position, 0, 1)) * (hi - lo)
    out = mesh.slice(normal=_unit(axis), origin=origin)
    if out.n_cells == 0:
        raise ResultsError("Il piano non interseca il dominio")
    return out.triangulate()


def clip_of(mesh: pv.DataSet, normal: str, position: float, invert: bool) -> pv.PolyData:
    axis = _axis(normal)
    lo, hi = mesh.bounds[2 * axis], mesh.bounds[2 * axis + 1]
    origin = list(mesh.center)
    origin[axis] = lo + float(np.clip(position, 0, 1)) * (hi - lo)
    clipped = mesh.clip(normal=_unit(axis), origin=origin, invert=invert)
    if clipped.n_cells == 0:
        raise ResultsError("Il clip ha rimosso l'intero dominio")
    return surface_of(clipped)


def streamlines_of(mesh: pv.DataSet, seeds: int, max_length: float | None) -> pv.PolyData:
    if "U" not in mesh.point_data:
        raise ResultsError("Campo U assente: nessuna linea di flusso")
    n = int(np.clip(seeds, 2, int(MAX_SEEDS ** 0.5)))
    xmin, xmax, ymin, ymax, zmin, zmax = mesh.bounds
    x = xmin + 0.02 * (xmax - xmin)
    ys = np.linspace(ymin + 0.1 * (ymax - ymin), ymax - 0.1 * (ymax - ymin), n)
    zs = np.linspace(zmin + 0.1 * (zmax - zmin), zmax - 0.1 * (zmax - zmin), n)
    pts = np.array([[x, y, z] for y in ys for z in zs])
    diag = float(np.linalg.norm([xmax - xmin, ymax - ymin, zmax - zmin]))
    # max_time e' un tempo di propagazione (lunghezza / velocita'), non una
    # lunghezza: lo si ricava dalla velocita' media del campo
    speed = float(np.mean(np.linalg.norm(np.asarray(mesh.point_data["U"]), axis=1))) or 1.0
    lines = mesh.streamlines_from_source(
        pv.PolyData(pts), vectors="U", integrator_type=45,
        max_time=(max_length or 3 * diag) / speed, max_steps=5000,
        integration_direction="forward", compute_vorticity=False,
    )
    if lines.n_points == 0:
        raise ResultsError("Nessuna linea di flusso generata (seed fuori dal dominio?)")
    return lines


def isosurface_of(mesh: pv.DataSet, field: str, value: float | None) -> pv.PolyData:
    _, scalars = _scalar(mesh, field)
    if scalars is None:
        raise ResultsError("Campo richiesto")
    if np.asarray(mesh.point_data[field]).ndim == 2:
        mesh = mesh.copy()
        mesh.point_data["_mag"] = scalars
        field = "_mag"
    iso = float(np.mean([scalars.min(), scalars.max()]) if value is None else value)
    out = mesh.contour(isosurfaces=[iso], scalars=field)
    if out.n_cells == 0:
        raise ResultsError(f"Nessuna isosuperficie a {iso:g} (range {scalars.min():g}..{scalars.max():g})")
    return out.triangulate()


def _axis(normal: str) -> int:
    try:
        return "xyz".index(normal.lower())
    except ValueError:
        raise ResultsError("normal deve essere x, y o z")


def _unit(axis: int) -> list[float]:
    v = [0.0, 0.0, 0.0]
    v[axis] = 1.0
    return v


def encode(poly: pv.PolyData, kind: str = "surface", fields: list[str] | None = None) -> bytes:
    """Serializza un PolyData nel formato OFB1."""
    buffers: dict[str, np.ndarray] = {"positions": np.asarray(poly.points, dtype="<f4").reshape(-1, 3)}

    if kind == "lines":
        segs = []
        arr = poly.lines
        i = 0
        while i < len(arr):
            n = int(arr[i])
            ids = arr[i + 1 : i + 1 + n]
            segs.append(np.stack([ids[:-1], ids[1:]], axis=1))
            i += n + 1
        indices = np.concatenate(segs).astype("<u4") if segs else np.zeros((0, 2), "<u4")
    else:
        tri = poly.triangulate() if not poly.is_all_triangles else poly
        indices = np.asarray(tri.faces).reshape(-1, 4)[:, 1:].astype("<u4")
    buffers["indices"] = indices.reshape(-1)

    meta_fields = {}
    for name in (fields if fields is not None else poly.point_data.keys()):
        if name not in poly.point_data:
            continue
        arr = np.asarray(poly.point_data[name], dtype="<f4")
        vals = np.linalg.norm(arr, axis=1) if arr.ndim == 2 and arr.shape[1] == 3 else arr.reshape(len(arr), -1)[:, 0]
        buffers[f"f:{name}"] = vals.astype("<f4")
        meta_fields[name] = {"buffer": f"f:{name}", "min": float(np.nanmin(vals)), "max": float(np.nanmax(vals))}

    header = {"kind": kind, "n_points": int(poly.n_points), "n_indices": int(indices.size), "buffers": {}, "fields": meta_fields}
    blob = b""
    for name, a in buffers.items():
        raw = np.ascontiguousarray(a).tobytes()
        header["buffers"][name] = {"offset": len(blob), "length": len(raw),
                                   "type": "u32" if a.dtype.kind == "u" else "f32"}
        blob += raw + b"\0" * (-len(raw) % 4)

    head = json.dumps(header).encode()
    head += b" " * (-len(head) % 4)
    return MAGIC + struct.pack("<I", len(head)) + head + blob


def decode(data: bytes) -> tuple[dict, dict[str, np.ndarray]]:
    """Inverso di encode (usato nei test e utile per script esterni)."""
    assert data[:4] == MAGIC, "formato non OFB1"
    (hlen,) = struct.unpack("<I", data[4:8])
    header = json.loads(data[8 : 8 + hlen])
    base = 8 + hlen
    out = {}
    for name, b in header["buffers"].items():
        dt = "<u4" if b["type"] == "u32" else "<f4"
        out[name] = np.frombuffer(data, dtype=dt, count=b["length"] // 4, offset=base + b["offset"])
    return header, out
