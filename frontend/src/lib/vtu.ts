/**
 * Lettore dei file `.vtu` (VTK XML UnstructuredGrid, formato ASCII) scritti
 * da `foamToVTK -ascii` per il volume interno (`VTK/<case>_<time>/internal.vtu`).
 *
 * Perche' non `DOMParser`, a differenza di lib/vtp.ts: un `.vtu` di una mesh
 * da qualche milione di celle e' un file da centinaia di MB fatto quasi solo
 * di numeri. Costruire un DOM di quegli stessi numeri (un nodo di testo per
 * ogni DataArray, piu' il parsing XML completo) usa molta piu' memoria del
 * dato stesso e blocca il thread principale per secondi. Qui si estrae solo
 * cio' che serve con due espressioni regolari: gli attributi di `<Piece>` e
 * i blocchi `<DataArray ...>...</DataArray>`.
 *
 * Il formato letto e' quello che scrive foamToVTK:
 *   <Piece NumberOfPoints="N" NumberOfCells="M">
 *     <Points><DataArray Name="Points" NumberOfComponents="3">...</DataArray></Points>
 *     <Cells>
 *       <DataArray Name="connectivity">...</DataArray>
 *       <DataArray Name="offsets">...</DataArray>
 *       <DataArray Name="types">...</DataArray>
 *     </Cells>
 *     <PointData><DataArray Name="p">...</DataArray>...</PointData>
 *
 * Solo `format="ascii"`: le sezioni binarie/appended non sono gestite (il
 * worker invoca sempre `foamToVTK -ascii`). Un DataArray non ASCII viene
 * ignorato invece di produrre numeri casuali.
 */

import type { VtpArray } from './vtp'

/** Numero di vertici per i tipi di cella VTK che compaiono in un caso
 * OpenFOAM. 1 = vertex, 3 = line, 5 = triangle, 9 = quad, 10 = tetra,
 * 12 = hexahedron, 13 = wedge, 14 = pyramid. */
export const VTK_CELL_VERTEX_COUNT: Record<number, number> = {
  1: 1,
  3: 2,
  5: 3,
  9: 4,
  10: 4,
  12: 8,
  13: 6,
  14: 5,
}

export interface VtuVolume {
  /** xyz per punto (3 valori per punto). */
  points: Float32Array
  /** Indici dei vertici di tutte le celle, uno dopo l'altro. */
  connectivity: Uint32Array
  /** offsets[i] = indice in connectivity subito dopo la cella i. */
  offsets: Uint32Array
  /** Tipo VTK della cella i (vedi VTK_CELL_VERTEX_COUNT). */
  types: Uint8Array
  /** Campi definiti sui punti (p, U, k, ...). */
  arrays: VtpArray[]
}

function attribute(attributes: string, name: string): string | null {
  const match = attributes.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`))
  return match ? match[1] : null
}

function numbers(text: string): Float32Array {
  const parts = text.trim().split(/\s+/)
  if (parts.length === 1 && parts[0] === '') return new Float32Array(0)

  const values = new Float32Array(parts.length)
  for (let i = 0; i < parts.length; i += 1) values[i] = Number(parts[i])
  return values
}

function integers(values: Float32Array): Uint32Array {
  const out = new Uint32Array(values.length)
  for (let i = 0; i < values.length; i += 1) out[i] = values[i]
  return out
}

export function parseVtu(text: string): VtuVolume {
  const piece = text.match(/<Piece\b([^>]*)>/)
  if (!piece) {
    throw new Error('File VTK XML senza <Piece>: non è un UnstructuredGrid')
  }

  const expectedPoints = Number(attribute(piece[1], 'NumberOfPoints') ?? '0')

  // Annotazioni esplicite: senza, TypeScript inferisce il tipo "stretto"
  // dell'allocazione vuota e ognuna delle assegnazioni successive (che
  // arrivano da `numbers`, quindi da un altro ArrayBuffer) diventa un errore
  // di tipo, non un errore reale.
  let points: Float32Array = new Float32Array(0)
  let connectivity: Uint32Array = new Uint32Array(0)
  let offsets: Uint32Array = new Uint32Array(0)
  let types: Uint8Array = new Uint8Array(0)
  const arrays: VtpArray[] = []

  // [\s\S] invece di ".": il contenuto di un DataArray e' su piu' righe e
  // non ha un limite di dimensione ragionevole per un match riga per riga.
  const dataArray = /<DataArray\b([^>]*)>([\s\S]*?)<\/DataArray>/g
  let match: RegExpExecArray | null

  while ((match = dataArray.exec(text)) !== null) {
    const attributes = match[1]
    // Default del formato XML VTK e' "ascii"; foamToVTK lo scrive comunque
    // esplicitamente. binary/appended: si salta, non si indovina.
    const format = attribute(attributes, 'format') ?? 'ascii'
    if (format !== 'ascii') continue

    const name = attribute(attributes, 'Name') ?? ''
    const components = Number(attribute(attributes, 'NumberOfComponents') ?? '1') || 1
    const values = numbers(match[2])

    if (name === 'Points') {
      points = values
      continue
    }
    if (name === 'connectivity') {
      connectivity = integers(values)
      continue
    }
    if (name === 'offsets') {
      offsets = integers(values)
      continue
    }
    if (name === 'types') {
      types = new Uint8Array(values.length)
      for (let i = 0; i < values.length; i += 1) types[i] = values[i]
      continue
    }

    // vtkGhostType e simili sono maschere di validazione della cella, non
    // campi fisici: non hanno senso nella legenda.
    if (!name || name === 'TimeValue' || name === 'vtkGhostType') continue
    if (values.length === 0) continue

    arrays.push({ name, components, values })
  }

  if (expectedPoints > 0 && points.length !== expectedPoints * 3) {
    throw new Error(
      `Coordinate dei punti incoerenti: attesi ${expectedPoints} punti, letti ${points.length / 3}`,
    )
  }

  if (points.length === 0) {
    throw new Error('File VTK XML senza coordinate dei punti valide')
  }

  if (offsets.length === 0 || types.length === 0 || connectivity.length === 0) {
    throw new Error('File VTK XML senza topologia delle celle (connectivity/offsets/types)')
  }

  if (offsets.length !== types.length) {
    throw new Error(
      `Topologia incoerente: ${offsets.length} offset per ${types.length} tipi di cella`,
    )
  }

  return { points, connectivity, offsets, types, arrays }
}
