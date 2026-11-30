/**
 * Lettore dei file `.vtp` (VTK XML PolyData, formato ASCII) scritti da
 * `foamToVTK -ascii`.
 *
 * Perche' un parser nostro invece di una libreria: il viewer nativo usava
 * vtk.js, ma il suo lettore XML non si carica in modo affidabile con Vite
 * (catena di dipendenze CommonJS interna: "Class extends value undefined").
 * Quello che serve qui e' un sottoinsieme piccolo e stabile del formato - il
 * file lo scrive foamToVTK, non un CAD - e `DOMParser` e' gia' nel browser:
 * nessuna dipendenza in piu' e niente da aggiornare a mano.
 *
 * Il formato letto:
 *   <Piece NumberOfPoints=.. NumberOfPolys=..>
 *     <Points><DataArray NumberOfComponents=3>...</DataArray></Points>
 *     <Polys>
 *       <DataArray Name="connectivity">...</DataArray>
 *       <DataArray Name="offsets">...</DataArray>
 *     </Polys>
 *     <PointData><DataArray Name="p">...</DataArray>...</PointData>
 * Ogni DataArray ASCII e' solo una lista di numeri separati da spazi o a capo.
 */

export interface VtpArray {
  name: string
  components: number
  values: Float32Array
}

export interface VtpMesh {
  /** xyz per punto. */
  points: Float32Array
  /** Indici dei triangoli (3 per triangolo). */
  indices: Uint32Array
  /** Campi definiti sui punti (p, U, k, ...). */
  arrays: VtpArray[]
}

function numbers(text: string | null | undefined): Float32Array {
  if (!text) return new Float32Array(0)

  // Il testo contiene newline e indentazione; split su whitespace e' sia
  // piu' semplice sia piu' tollerante di un parse riga per riga.
  const parts = text.trim().split(/\s+/)
  if (parts.length === 1 && parts[0] === '') return new Float32Array(0)

  const values = new Float32Array(parts.length)
  for (let i = 0; i < parts.length; i += 1) values[i] = Number(parts[i])
  return values
}

function dataArrayText(parent: Element | null, name?: string): string | null {
  if (!parent) return null

  for (const node of Array.from(parent.children)) {
    if (node.tagName !== 'DataArray') continue
    if (name && node.getAttribute('Name') !== name) continue
    return node.textContent
  }

  return null
}

export function parseVtp(text: string): VtpMesh {
  const doc = new DOMParser().parseFromString(text, 'application/xml')

  const parseError = doc.querySelector('parsererror')
  if (parseError) {
    throw new Error('File VTK XML illeggibile (XML non valido)')
  }

  const piece = doc.querySelector('Piece')
  if (!piece) {
    throw new Error('File VTK XML senza <Piece>: non e\' un PolyData')
  }

  const expectedPoints = Number(piece.getAttribute('NumberOfPoints') ?? '0')
  const points = numbers(dataArrayText(piece.querySelector('Points')))

  if (points.length < 3 || (expectedPoints > 0 && points.length !== expectedPoints * 3)) {
    throw new Error('File VTK XML senza coordinate dei punti valide')
  }

  const polys = piece.querySelector('Polys')
  const connectivity = numbers(dataArrayText(polys, 'connectivity'))
  const offsets = numbers(dataArrayText(polys, 'offsets'))
  const indices: number[] = []

  // offsets dice dove finisce la cella i: la differenza con il precedente e'
  // il numero di punti della cella. Le patch di bordo di foamToVTK sono
  // triangoli o quad, ma la ventola copre anche i poligoni piu' grandi senza
  // scartare nulla.
  let start = 0
  for (let cell = 0; cell < offsets.length; cell += 1) {
    const end = offsets[cell]
    const size = end - start

    if (size >= 3) {
      for (let i = 1; i < size - 1; i += 1) {
        indices.push(connectivity[start], connectivity[start + i], connectivity[start + i + 1])
      }
    }

    start = end
  }

  const arrays: VtpArray[] = []
  const pointData = piece.querySelector('PointData')

  for (const node of Array.from(pointData?.children ?? [])) {
    if (node.tagName !== 'DataArray') continue

    const name = node.getAttribute('Name') ?? ''
    // TimeValue e' un metadato del file, non un campo da colorare.
    if (!name || name === 'TimeValue') continue
    if (node.getAttribute('format') !== 'ascii') continue

    const components = Number(node.getAttribute('NumberOfComponents') ?? '1') || 1
    const values = numbers(node.textContent)
    if (values.length === 0) continue

    arrays.push({ name, components, values })
  }

  return { points, indices: new Uint32Array(indices), arrays }
}

/** Valori scalari di un campo: le grandezze vettoriali diventano il modulo,
 * che e' quello che si colora in ogni post-processore. */
export function scalarValues(array: VtpArray): Float32Array {
  if (array.components === 1) return array.values

  const tuples = Math.floor(array.values.length / array.components)
  const out = new Float32Array(tuples)

  for (let i = 0; i < tuples; i += 1) {
    let sum = 0
    for (let c = 0; c < array.components; c += 1) {
      const value = array.values[i * array.components + c]
      sum += value * value
    }
    out[i] = Math.sqrt(sum)
  }

  return out
}

export function valueRange(values: Float32Array): [number, number] {
  if (values.length === 0) return [0, 1]

  let low = Infinity
  let high = -Infinity

  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]
    if (!Number.isFinite(value)) continue
    if (value < low) low = value
    if (value > high) high = value
  }

  if (!Number.isFinite(low) || !Number.isFinite(high)) return [0, 1]

  // Range "piatto" (campo uniforme, es. U sulle pareti con noSlip) restituito
  // cosi' com'e': e' il chiamante a decidere come colorarlo, mentre allargarlo
  // a [low, low+1] faceva comparire in legenda un intervallo che non esiste.
  return [low, high]
}
