/**
 * Geometria derivata da un volume `.vtu`: sezioni piane, iso-superfici e
 * linee di flusso.
 *
 * Tutto si riduce allo stesso problema: intersecare una cella con un campo
 * scalare lineare. Una cella (esaedro, tetraedro, cuneo, piramide) e' convessa
 * e il campo e' interpolato linearmente sui suoi vertici, quindi
 *
 *   - una sezione piana e'
 *   - un'iso-superficie e'
 *
 * in entrambi i casi un poligono convesso i cui vertici stanno sugli spigoli
 * della cella. Si raccolgono i punti sugli spigoli, si ordinano per angolo
 * attorno al centroide e si triangola a ventaglio. Due celle vicine calcolano
 * lo stesso punto di intersezione sullo spigolo condiviso (stessa
 * interpolazione), quindi la superficie non ha crepe tra una cella e l'altra.
 *
 * Un vero marching cubes sulle tabelle dei 256 casi darebbe lo stesso
 * risultato per le celle esagonali e non funzionerebbe per cunei e piramidi;
 * questo approccio copre tutti i tipi che foamToVTK scrive.
 */

import type { VtpArray } from './vtp'
import { VTK_CELL_VERTEX_COUNT, type VtuVolume } from './vtu'

/** Spigoli locali per tipo di cella VTK (indici dei vertici della cella). */
const CELL_EDGES: Record<number, ReadonlyArray<readonly [number, number]>> = {
  3: [[0, 1]],
  5: [[0, 1], [1, 2], [2, 0]],
  9: [[0, 1], [1, 2], [2, 3], [3, 0]],
  // Tetraedro: base 0-1-2, apice 3.
  10: [[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]],
  // Esaedro VTK: faccia 0-1-2-3 sotto, 4-5-6-7 sopra.
  12: [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ],
  // Cuneo: triangolo 0-1-2 sotto, 3-4-5 sopra.
  13: [
    [0, 1], [1, 2], [2, 0],
    [3, 4], [4, 5], [5, 3],
    [0, 3], [1, 4], [2, 5],
  ],
  // Piramide: base 0-1-2-3, apice 4.
  14: [[0, 1], [1, 2], [2, 3], [3, 0], [0, 4], [1, 4], [2, 4], [3, 4]],
}

export interface ExtractedSurface {
  /** xyz per vertice, gia' triangolato. */
  positions: Float32Array
  /** Valore del campo di colore per vertice (interpolato). */
  values: Float32Array
  /** Valore scalare usato per l'iso-superficie (assente per le sezioni). */
  isoValue?: number
}

interface CellSlice {
  polygon: number[]
  colors: number[]
}

/**
 * Poligono di intersezione di una cella con il piano `distance = 0`.
 *
 * `distance(index)` e `color(index)` sono definite sui vertici globali della
 * mesh. I vertici esattamente sul piano vengono tenuti una volta sola: senza
 * il dedupe, una iso-superficie che passa per un vertice produce triangoli
 * degeneri (e tre punti coincidenti fanno fallire il calcolo della normale).
 */
function crossSection(
  vertexIds: ArrayLike<number>,
  type: number,
  points: Float32Array,
  distance: (index: number) => number,
  color: (index: number) => number,
): CellSlice | null {
  const edges = CELL_EDGES[type]
  if (!edges) return null

  const count = Math.min(vertexIds.length, VTK_CELL_VERTEX_COUNT[type] ?? vertexIds.length)

  const polygon: number[] = []
  const colors: number[] = []

  const push = (x: number, y: number, z: number, value: number) => {
    // Dedupe a 1e-9: due spigoli che condividono un vertice sul piano
    // calcolano lo stesso punto, e ripeterlo produce triangoli di area 0.
    for (let i = 0; i < polygon.length; i += 3) {
      if (
        Math.abs(polygon[i] - x) < 1e-9 &&
        Math.abs(polygon[i + 1] - y) < 1e-9 &&
        Math.abs(polygon[i + 2] - z) < 1e-9
      ) {
        return
      }
    }
    polygon.push(x, y, z)
    colors.push(value)
  }

  for (const [a, b] of edges) {
    if (a >= count || b >= count) continue

    const indexA = vertexIds[a]
    const indexB = vertexIds[b]
    const distanceA = distance(indexA)
    const distanceB = distance(indexB)

    if (distanceA === 0 && distanceB === 0) continue

    if (distanceA === 0) {
      push(
        points[indexA * 3],
        points[indexA * 3 + 1],
        points[indexA * 3 + 2],
        color(indexA),
      )
      continue
    }

    if (distanceB === 0) {
      push(
        points[indexB * 3],
        points[indexB * 3 + 1],
        points[indexB * 3 + 2],
        color(indexB),
      )
      continue
    }

    if ((distanceA < 0) === (distanceB < 0)) continue

    const t = distanceA / (distanceA - distanceB)
    const x = points[indexA * 3] + (points[indexB * 3] - points[indexA * 3]) * t
    const y = points[indexA * 3 + 1] + (points[indexB * 3 + 1] - points[indexA * 3 + 1]) * t
    const z = points[indexA * 3 + 2] + (points[indexB * 3 + 2] - points[indexA * 3 + 2]) * t

    push(x, y, z, color(indexA) + (color(indexB) - color(indexA)) * t)
  }

  if (polygon.length < 9) return null

  return { polygon, colors }
}

/**
 * Ordina i vertici di un poligono convesso per angolo attorno al centroide e
 * lo triangola a ventaglio.
 *
 * Il piano del poligono si ricostruisce da due vertici estremi: usare la
 * normale "media" non funziona qui, perche' i punti arrivano in ordine di
 * spigolo (nessun ordine geometrico) e una normale calcolata su una terna
 * qualsiasi puo' essere degenere.
 */
function triangulatePolygon(
  polygon: number[],
  colors: number[],
  positions: number[],
  values: number[],
): void {
  const count = polygon.length / 3

  let cx = 0
  let cy = 0
  let cz = 0
  for (let i = 0; i < count; i += 1) {
    cx += polygon[i * 3]
    cy += polygon[i * 3 + 1]
    cz += polygon[i * 3 + 2]
  }
  cx /= count
  cy /= count
  cz /= count

  // Coppia di vertici il piu' distanti possibile dal centroide: definiscono
  // il piano e l'asse di riferimento per l'angolo.
  let first = -1
  let second = -1
  let bestFirst = -1
  let bestSecond = -1

  for (let i = 0; i < count; i += 1) {
    const dx = polygon[i * 3] - cx
    const dy = polygon[i * 3 + 1] - cy
    const dz = polygon[i * 3 + 2] - cz
    const d = dx * dx + dy * dy + dz * dz
    if (d > bestFirst) {
      bestFirst = d
      first = i
    }
  }

  if (first < 0 || bestFirst <= 0) return

  const ax = polygon[first * 3] - cx
  const ay = polygon[first * 3 + 1] - cy
  const az = polygon[first * 3 + 2] - cz
  const aLength = Math.sqrt(ax * ax + ay * ay + az * az)
  const ux = ax / aLength
  const uy = ay / aLength
  const uz = az / aLength

  for (let i = 0; i < count; i += 1) {
    if (i === first) continue
    const dx = polygon[i * 3] - cx
    const dy = polygon[i * 3 + 1] - cy
    const dz = polygon[i * 3 + 2] - cz
    const cross = Math.hypot(uy * dz - uz * dy, uz * dx - ux * dz, ux * dy - uy * dx)
    if (cross > bestSecond) {
      bestSecond = cross
      second = i
    }
  }

  if (second < 0 || bestSecond < 1e-14) return

  const bx = polygon[second * 3] - cx
  const by = polygon[second * 3 + 1] - cy
  const bz = polygon[second * 3 + 2] - cz

  // normale = u x (b - centroide); v = normale x u completa la base.
  let nx = uy * bz - uz * by
  let ny = uz * bx - ux * bz
  let nz = ux * by - uy * bx
  const nLength = Math.hypot(nx, ny, nz)
  if (nLength < 1e-14) return
  nx /= nLength
  ny /= nLength
  nz /= nLength

  const vx = ny * uz - nz * uy
  const vy = nz * ux - nx * uz
  const vz = nx * uy - ny * ux

  const angles = new Array<number>(count)
  for (let i = 0; i < count; i += 1) {
    const dx = polygon[i * 3] - cx
    const dy = polygon[i * 3 + 1] - cy
    const dz = polygon[i * 3 + 2] - cz
    angles[i] = Math.atan2(dx * vx + dy * vy + dz * vz, dx * ux + dy * uy + dz * uz)
  }

  const order = Array.from({ length: count }, (_, i) => i)
    .sort((a, b) => angles[a] - angles[b])

  for (let i = 1; i < count - 1; i += 1) {
    for (const vertex of [order[0], order[i], order[i + 1]]) {
      positions.push(
        polygon[vertex * 3],
        polygon[vertex * 3 + 1],
        polygon[vertex * 3 + 2],
      )
      values.push(colors[vertex])
    }
  }
}

function forEachCell(
  volume: VtuVolume,
  visit: (vertexIds: ArrayLike<number>, type: number) => void,
): void {
  let start = 0

  for (let cell = 0; cell < volume.offsets.length; cell += 1) {
    const end = volume.offsets[cell]
    if (end > start) {
      visit(volume.connectivity.subarray(start, end), volume.types[cell])
    }
    start = end
  }
}

function scalarReader(array: VtpArray): (index: number) => number {
  if (array.components === 1) {
    return index => array.values[index]
  }

  // I vettori si colorano col modulo, come nel viewer delle patch.
  const components = array.components
  return index => {
    let sum = 0
    for (let c = 0; c < components; c += 1) {
      const value = array.values[index * components + c]
      sum += value * value
    }
    return Math.sqrt(sum)
  }
}

/**
 * Sezione piana del volume: `axis` 0/1/2 = x/y/z, `position` in metri.
 * Il colore e' il campo scelto interpolato sulla sezione.
 */
export function extractSlice(
  volume: VtuVolume,
  scalars: VtpArray,
  axis: 0 | 1 | 2,
  position: number,
): ExtractedSurface {
  const positions: number[] = []
  const values: number[] = []
  const color = scalarReader(scalars)

  forEachCell(volume, (vertexIds, type) => {
    if (!CELL_EDGES[type]) return

    const slice = crossSection(
      vertexIds,
      type,
      volume.points,
      index => volume.points[index * 3 + axis] - position,
      color,
    )

    if (slice) triangulatePolygon(slice.polygon, slice.colors, positions, values)
  })

  return {
    positions: new Float32Array(positions),
    values: new Float32Array(values),
  }
}

/**
 * Iso-superficie `scalars = value`. `colorField` e' il campo con cui
 * colorarla (di norma lo stesso, oppure la pressione su una iso-superficie di
 * velocita'); se assente la superficie e' a colore uniforme.
 */
export function extractIsoSurface(
  volume: VtuVolume,
  scalars: VtpArray,
  value: number,
  colorField?: VtpArray,
): ExtractedSurface {
  const positions: number[] = []
  const values: number[] = []
  const scalar = scalarReader(scalars)
  const color = colorField ? scalarReader(colorField) : () => value

  forEachCell(volume, (vertexIds, type) => {
    if (!CELL_EDGES[type]) return

    const slice = crossSection(
      vertexIds,
      type,
      volume.points,
      index => scalar(index) - value,
      color,
    )

    if (slice) triangulatePolygon(slice.polygon, slice.colors, positions, values)
  })

  return {
    positions: new Float32Array(positions),
    values: new Float32Array(values),
    isoValue: value,
  }
}

/* ------------------------------------------------------------------ *
 * Linee di flusso
 *
 * Non c'e' una griglia: il volume e' una mesh non strutturata. Per
 * interpolare la velocita' in un punto arbitrario si costruisce una griglia
 * uniforme di bucket sui vertici della mesh e si interpola (media pesata
 * sull'inverso della distanza) sui vertici del bucket piu' vicino.
 *
 * Approssimazione dichiarata: un'interpolazione barycentrica per cella
 * sarebbe piu' precisa, ma richiederebbe di cercare la cella contenente il
 * punto a ogni passo di integrazione (una ricerca spaziale per cella, non per
 * punto). Per una linea di flusso - che serve a *capire* il campo, non a
 * misurarlo - la media pesata sui vertici vicini e' indistinguibile a occhio
 * dentro una zona di raffinamento, e resta veloce anche su mesh grandi.
 * ------------------------------------------------------------------ */

/** Interpolatore di un campo vettoriale sui vertici della mesh. */
class VertexField {
  private buckets = new Map<number, number[]>()
  private min: [number, number, number]
  private size: [number, number, number]
  private cell: number
  private dims: [number, number, number]

  constructor(
    private points: Float32Array,
    private values: Float32Array,
    private components: number,
  ) {
    const min: [number, number, number] = [Infinity, Infinity, Infinity]
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]

    for (let i = 0; i < points.length; i += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        min[axis] = Math.min(min[axis], points[i + axis])
        max[axis] = Math.max(max[axis], points[i + axis])
      }
    }

    this.min = min
    this.size = [
      Math.max(max[0] - min[0], 1e-9),
      Math.max(max[1] - min[1], 1e-9),
      Math.max(max[2] - min[2], 1e-9),
    ]

    // Bucket dimensionati sul numero di vertici, non su una costante: con
    // 8 punti (una cella) una griglia 64^3 avrebbe quasi tutti i bucket
    // vuoti e una ricerca nel vicinato non troverebbe mai nulla. La radice
    // cubica da' ~1 vertice per bucket su una distribuzione uniforme, che
    // e' quello che serve a una media pesata sui vicini; il tetto a 96
    // mantiene piccolo il numero di bucket (96^3 = 884k chiavi teoriche,
    // ma solo quelle occupate finiscono nella mappa).
    const pointCount = Math.max(1, points.length / 3)
    const target = Math.min(96, Math.max(2, Math.round(Math.cbrt(pointCount))))
    this.cell = Math.max(
      this.size[0] / target,
      this.size[1] / target,
      this.size[2] / target,
      1e-9,
    )
    this.dims = this.size.map(length =>
      Math.max(1, Math.min(256, Math.ceil(length / this.cell))),
    ) as [number, number, number]

    for (let index = 0; index < points.length / 3; index += 1) {
      const key = this.key(points[index * 3], points[index * 3 + 1], points[index * 3 + 2])
      const bucket = this.buckets.get(key)
      if (bucket) bucket.push(index)
      else this.buckets.set(key, [index])
    }
  }

  private key(x: number, y: number, z: number): number {
    const ix = Math.min(this.dims[0] - 1, Math.max(0, Math.floor((x - this.min[0]) / this.cell)))
    const iy = Math.min(this.dims[1] - 1, Math.max(0, Math.floor((y - this.min[1]) / this.cell)))
    const iz = Math.min(this.dims[2] - 1, Math.max(0, Math.floor((z - this.min[2]) / this.cell)))
    return (ix * this.dims[1] + iy) * this.dims[2] + iz
  }

  /** Velocita' nel punto, o null se non ci sono vertici abbastanza vicini. */
  sample(x: number, y: number, z: number, out: Float32Array): boolean {
    const cx = Math.floor((x - this.min[0]) / this.cell)
    const cy = Math.floor((y - this.min[1]) / this.cell)
    const cz = Math.floor((z - this.min[2]) / this.cell)

    const candidates: number[] = []

    for (let radius = 0; radius <= 3 && candidates.length < 4; radius += 1) {
      for (let ix = cx - radius; ix <= cx + radius; ix += 1) {
        if (ix < 0 || ix >= this.dims[0]) continue
        for (let iy = cy - radius; iy <= cy + radius; iy += 1) {
          if (iy < 0 || iy >= this.dims[1]) continue
          for (let iz = cz - radius; iz <= cz + radius; iz += 1) {
            if (iz < 0 || iz >= this.dims[2]) continue
            const bucket = this.buckets.get((ix * this.dims[1] + iy) * this.dims[2] + iz)
            if (bucket) for (const index of bucket) candidates.push(index)
          }
        }
      }
    }

    if (candidates.length === 0) return false

    // Solo i 8 vertici piu' vicini: oltre, la media pesata comincia a
    // "tirare" verso zone diverse del campo.
    const distances = candidates.map(index => {
      const dx = this.points[index * 3] - x
      const dy = this.points[index * 3 + 1] - y
      const dz = this.points[index * 3 + 2] - z
      return dx * dx + dy * dy + dz * dz
    })

    const nearest = distances
      .map((distance, index) => ({ distance, index: candidates[index] }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 8)

    let total = 0
    for (let component = 0; component < this.components; component += 1) out[component] = 0

    for (const { distance, index } of nearest) {
      const weight = 1 / (Math.sqrt(distance) + 1e-12)
      total += weight
      for (let component = 0; component < this.components; component += 1) {
        out[component] += this.values[index * this.components + component] * weight
      }
    }

    if (total === 0) return false
    for (let component = 0; component < this.components; component += 1) {
      out[component] /= total
    }
    return true
  }
}

export interface StreamlineResult {
  /** Coppie di punti per LineSegments (6 valori per segmento). */
  positions: Float32Array
  /** Modulo della velocita' per ogni vertice (colore). */
  values: Float32Array
}

export interface StreamlineOptions {
  /** Numero di semi sulla faccia di ingresso. */
  seedCount?: number
  /** Passo di integrazione in metri; default = diagonale / 400. */
  stepSize?: number
  /** Passi massimi per linea. */
  maxSteps?: number
  /** Direzione di integrazione: +1 segue il flusso, -1 lo risale. */
  direction?: 1 | -1
}

/**
 * Linee di flusso in avanti (RK2 midpoint) seminate su un reticolo nella
 * faccia di ingresso del dominio (x-min, la stessa direzione di `inlet`).
 * L'integrazione si ferma quando esce dal dominio, quando la velocita' e'
 * nulla o al numero massimo di passi.
 */
export function extractStreamlines(
  volume: VtuVolume,
  velocity: VtpArray,
  options: StreamlineOptions = {},
): StreamlineResult {
  const seedCount = Math.max(1, Math.min(256, options.seedCount ?? 25))
  const direction = options.direction ?? 1
  const maxSteps = Math.max(10, Math.min(5000, options.maxSteps ?? 600))

  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
  for (let i = 0; i < volume.points.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      bounds.min[axis] = Math.min(bounds.min[axis], volume.points[i + axis])
      bounds.max[axis] = Math.max(bounds.max[axis], volume.points[i + axis])
    }
  }

  const span = [
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2],
  ]
  const diagonal = Math.hypot(span[0], span[1], span[2]) || 1
  const step = options.stepSize && options.stepSize > 0 ? options.stepSize : diagonal / 400

  const field = new VertexField(volume.points, velocity.values, velocity.components)
  const velocityAt = new Float32Array(3)
  const midpoint = new Float32Array(3)

  const positions: number[] = []
  const values: number[] = []

  // Reticolo quadrato di semi sulla faccia x-min, dentro il 10-90% del
  // dominio in y e z: sui bordi il campo e' estrapolato e le linee
  // partono gia' fuori.
  const columns = Math.max(1, Math.round(Math.sqrt(seedCount)))
  const rows = Math.max(1, Math.ceil(seedCount / columns))

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      let y = bounds.min[1] + span[1] * (0.1 + 0.8 * ((row + 0.5) / rows))
      let z = bounds.min[2] + span[2] * (0.1 + 0.8 * ((column + 0.5) / columns))
      let x = bounds.min[0] + span[0] * 0.01

      if (!field.sample(x, y, z, velocityAt)) continue

      let previousX = x
      let previousY = y
      let previousZ = z
      let previousValue = Math.hypot(velocityAt[0], velocityAt[1], velocityAt[2])

      for (let stepIndex = 0; stepIndex < maxSteps; stepIndex += 1) {
        let speed = Math.hypot(velocityAt[0], velocityAt[1], velocityAt[2])
        if (speed < 1e-12) break

        // Midpoint: si valuta la velocita' a meta' passo e la si usa per
        // avanzare. Con il solo Eulero le linee curvano verso l'esterno
        // nelle zone di ricircolo.
        const halfX = x + (direction * velocityAt[0] / speed) * step * 0.5
        const halfY = y + (direction * velocityAt[1] / speed) * step * 0.5
        const halfZ = z + (direction * velocityAt[2] / speed) * step * 0.5

        if (!field.sample(halfX, halfY, halfZ, midpoint)) break
        const halfSpeed = Math.hypot(midpoint[0], midpoint[1], midpoint[2])
        if (halfSpeed < 1e-12) break

        x += (direction * midpoint[0] / halfSpeed) * step
        y += (direction * midpoint[1] / halfSpeed) * step
        z += (direction * midpoint[2] / halfSpeed) * step

        if (
          x < bounds.min[0] || x > bounds.max[0] ||
          y < bounds.min[1] || y > bounds.max[1] ||
          z < bounds.min[2] || z > bounds.max[2]
        ) {
          break
        }

        if (!field.sample(x, y, z, velocityAt)) break
        speed = Math.hypot(velocityAt[0], velocityAt[1], velocityAt[2])

        positions.push(previousX, previousY, previousZ, x, y, z)
        values.push(previousValue, speed)

        previousX = x
        previousY = y
        previousZ = z
        previousValue = speed

        if (speed === 0) break
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    values: new Float32Array(values),
  }
}

/** Bounding box dei punti del volume, per inquadrare la camera. */
export function volumeBounds(volume: VtuVolume): {
  min: [number, number, number]
  max: [number, number, number]
} {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]

  for (let i = 0; i < volume.points.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis], volume.points[i + axis])
      max[axis] = Math.max(max[axis], volume.points[i + axis])
    }
  }

  return { min, max }
}
