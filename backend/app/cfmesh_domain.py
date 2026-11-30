"""Dominio per cfMesh in aerodinamica esterna.

`cartesianMesh` mescola il volume *delimitato* dalla superficie: dargli lo
STL dell'oggetto produce la mesh del suo interno, che per un'auto o un
profilo alare e' esattamente il contrario di quello che serve. La mesh del
fluido attorno all'oggetto si ottiene passando a cfMesh una superficie che
racchiude il dominio (il "box" del tunnel) e contiene l'oggetto come cavita'.

Il file che scriviamo qui e' composto da tre solid:
  - `inlet`  la faccia x-min del dominio (dove entra il flusso)
  - `outlet` le altre cinque facce (pressione imposta, U estrapolata)
  - `walls`  la geometria dell'oggetto, copiata dallo STL dell'utente

cfMesh crea una patch per ogni nome di solid (solid con lo stesso nome
finiscono nella stessa patch), quindi il caso esce gia' con le patch che le
boundary condition di default si aspettano - vedi la verifica in
docs/AUDIT.md. Verificato con cartesianMesh di OpenFOAM v2406: con il solo
oggetto la mesh e' il suo interno, con box + oggetto le celle sono quelle
del fluido e le patch sono inlet/outlet/walls.

La geometria resta dentro `constant/triSurface/<stem>_domain.stl` accanto
allo STL originale, che viene ricostruito a ogni salvataggio della config:
non e' un dato dell'utente e non va modificato a mano.
"""

from __future__ import annotations

import struct
from pathlib import Path

INLET_SOLID = "inlet"
OUTLET_SOLID = "outlet"
WALL_SOLID = "walls"

# Una faccia del box: quattro vertici in ordine antiorario visto da fuori,
# cosi' la normale punta fuori dal fluido (cfMesh accetta anche normali
# invertite, ma un file leggibile lo si guarda anche in ParaView).
_BOX_FACES = (
    (0, 3, 2, 1),  # z-min
    (4, 5, 6, 7),  # z-max
    (0, 1, 5, 4),  # y-min
    (1, 2, 6, 5),  # x-max
    (2, 3, 7, 6),  # y-max
    (3, 0, 4, 7),  # x-min -> inlet
)

Triangle = tuple[tuple[float, float, float], tuple[float, float, float], tuple[float, float, float]]


def _read_binary(data: bytes, count: int) -> list[Triangle]:
    triangles = []
    for index in range(count):
        base = 84 + index * 50 + 12  # salta la normale, che ricalcoliamo
        values = struct.unpack_from("<9f", data, base)
        triangles.append(
            (
                (values[0], values[1], values[2]),
                (values[3], values[4], values[5]),
                (values[6], values[7], values[8]),
            )
        )
    return triangles


def _read_ascii(text: str) -> list[Triangle]:
    triangles = []
    current: list[tuple[float, float, float]] = []

    for line in text.splitlines():
        parts = line.split()
        if len(parts) == 4 and parts[0] == "vertex":
            current.append((float(parts[1]), float(parts[2]), float(parts[3])))
            if len(current) == 3:
                triangles.append((current[0], current[1], current[2]))
                current = []

    return triangles


def read_stl(path: Path) -> list[Triangle]:
    """Triangoli di uno STL, ASCII o binario.

    Il formato non si indovina dal contenuto: un file binario puo' iniziare
    con "solid" (basta che quel testo sia nei primi 80 byte di header), e un
    file ASCII puo' avere una lunghezza che sembra quella di un binario. La
    dimensione esatta (84 + 50 * n) e' l'unico test affidabile.
    """

    data = path.read_bytes()

    if len(data) >= 84:
        count = struct.unpack_from("<I", data, 80)[0]
        if count > 0 and 84 + count * 50 == len(data):
            return _read_binary(data, count)

    return _read_ascii(data.decode("utf-8", errors="ignore"))


def _normal(a, b, c) -> tuple[float, float, float]:
    ux, uy, uz = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
    vx, vy, vz = (c[0] - a[0], c[1] - a[1], c[2] - a[2])
    nx, ny, nz = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
    length = (nx * nx + ny * ny + nz * nz) ** 0.5

    if length == 0:
        return (0.0, 0.0, 0.0)

    return (nx / length, ny / length, nz / length)


def _facet(out: list[str], triangle: Triangle) -> None:
    a, b, c = triangle
    nx, ny, nz = _normal(a, b, c)
    out.append(f"  facet normal {nx:.6g} {ny:.6g} {nz:.6g}")
    out.append("    outer loop")
    for point in (a, b, c):
        out.append(f"      vertex {point[0]:.9g} {point[1]:.9g} {point[2]:.9g}")
    out.append("    endloop")
    out.append("  endfacet")


def _box_triangles(domain_min, domain_max) -> tuple[list[Triangle], list[Triangle]]:
    x0, y0, z0 = domain_min
    x1, y1, z1 = domain_max

    vertices = [
        (x0, y0, z0),
        (x1, y0, z0),
        (x1, y1, z0),
        (x0, y1, z0),
        (x0, y0, z1),
        (x1, y0, z1),
        (x1, y1, z1),
        (x0, y1, z1),
    ]

    inlet: list[Triangle] = []
    outlet: list[Triangle] = []

    for face in _BOX_FACES:
        a, b, c, d = (vertices[i] for i in face)
        target = inlet if face == (3, 0, 4, 7) else outlet
        target.append((a, b, c))
        target.append((a, c, d))

    return inlet, outlet


def domain_path(case_dir: Path, stl_file: str) -> Path:
    return case_dir / "constant/triSurface" / f"{Path(stl_file).stem}_domain.stl"


def build_external_domain(
    case_dir: Path,
    stl_file: str,
    domain_min,
    domain_max,
) -> Path:
    """Scrive lo STL di dominio (box + oggetto come cavita') e ne restituisce
    il percorso. Solleva FileNotFoundError se l'STL dell'oggetto non c'e':
    meglio un errore al salvataggio della config che un cartesianMesh senza
    surfaceFile.
    """

    source = case_dir / "constant/triSurface" / Path(stl_file).name
    if not source.is_file():
        raise FileNotFoundError(f"STL non trovato per il dominio cfMesh: {source}")

    triangles = read_stl(source)
    if not triangles:
        raise ValueError(f"Lo STL {source.name} non contiene triangoli leggibili")

    inlet, outlet = _box_triangles(domain_min, domain_max)

    lines: list[str] = []

    for name, faces in ((INLET_SOLID, inlet), (OUTLET_SOLID, outlet)):
        lines.append(f"solid {name}")
        for triangle in faces:
            _facet(lines, triangle)
        lines.append(f"endsolid {name}")

    lines.append(f"solid {WALL_SOLID}")
    for triangle in triangles:
        _facet(lines, triangle)
    lines.append(f"endsolid {WALL_SOLID}")

    target = domain_path(case_dir, stl_file)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")

    return target
