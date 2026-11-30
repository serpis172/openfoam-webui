import { describe, expect, it } from 'vitest'
import { parseVtu } from './vtu'
import { extractIsoSurface, extractSlice, extractStreamlines, volumeBounds } from './volume'
import { colorRange, normalize, percentileRange, valueRange } from './colorRange'

/**
 * Un solo esaedro unitario con 8 punti: e' il caso piu' piccolo che esercita
 * tutte le strade (topologia, DataArray, sezione, iso-superficie, linee di
 * flusso) senza dipendere da un file VTK esterno.
 */
const VTU = `<?xml version="1.0"?>
<VTKFile type="UnstructuredGrid" version="0.1" byte_order="LittleEndian">
  <UnstructuredGrid>
    <Piece NumberOfPoints="8" NumberOfCells="1">
      <Points>
        <DataArray type="Float32" Name="Points" NumberOfComponents="3" format="ascii">
          0 0 0
          1 0 0
          1 1 0
          0 1 0
          0 0 1
          1 0 1
          1 1 1
          0 1 1
        </DataArray>
      </Points>
      <Cells>
        <DataArray type="Int32" Name="connectivity" format="ascii">
          0 1 2 3 4 5 6 7
        </DataArray>
        <DataArray type="Int32" Name="offsets" format="ascii">
          8
        </DataArray>
        <DataArray type="UInt8" Name="types" format="ascii">
          12
        </DataArray>
      </Cells>
      <PointData>
        <DataArray type="Float32" Name="p" NumberOfComponents="1" format="ascii">
          0 1 2 3 4 5 6 7
        </DataArray>
        <DataArray type="Float32" Name="U" NumberOfComponents="3" format="ascii">
          10 0 0
          10 0 0
          10 0 0
          10 0 0
          10 0 0
          10 0 0
          10 0 0
          10 0 0
        </DataArray>
        <DataArray type="Float32" Name="TimeValue" NumberOfComponents="1" format="ascii">
          0
        </DataArray>
      </PointData>
    </Piece>
  </UnstructuredGrid>
</VTKFile>`

describe('parseVtu', () => {
  it('legge punti, topologia e campi di punto', () => {
    const volume = parseVtu(VTU)

    expect(volume.points.length).toBe(24)
    expect(Array.from(volume.offsets)).toEqual([8])
    expect(Array.from(volume.types)).toEqual([12])
    expect(volume.connectivity.length).toBe(8)

    const names = volume.arrays.map(array => array.name)
    // TimeValue e' un metadato, non un campo da colorare.
    expect(names).toEqual(['p', 'U'])
    expect(volume.arrays.find(array => array.name === 'U')?.components).toBe(3)
  })

  it('rifiuta un file senza topologia invece di disegnare nulla', () => {
    expect(() => parseVtu('<VTKFile><Piece NumberOfPoints="0"></Piece></VTKFile>')).toThrow()
  })
})

describe('extractSlice', () => {
  it('taglia l esaedro a meta quota con quattro vertici interpolati', () => {
    const volume = parseVtu(VTU)
    const p = volume.arrays.find(array => array.name === 'p')!
    const slice = extractSlice(volume, p, 2, 0.5)

    // Quadrato -> 2 triangoli -> 6 vertici.
    expect(slice.positions.length).toBe(18)
    expect(slice.values.length).toBe(6)

    // Tutti i valori stanno sul piano z = 0.5, a meta' tra 0..3 e 4..7.
    for (let i = 0; i < slice.values.length; i += 1) {
      expect(slice.values[i]).toBeGreaterThanOrEqual(1.5)
      expect(slice.values[i]).toBeLessThanOrEqual(5.5)
    }

    for (let i = 2; i < slice.positions.length; i += 3) {
      expect(slice.positions[i]).toBeCloseTo(0.5, 6)
    }
  })

  it('restituisce una sezione vuota fuori dal volume', () => {
    const volume = parseVtu(VTU)
    const p = volume.arrays.find(array => array.name === 'p')!
    expect(extractSlice(volume, p, 0, 5).positions.length).toBe(0)
  })
})

describe('extractIsoSurface', () => {
  it('costruisce il piano iso a meta campo', () => {
    const volume = parseVtu(VTU)
    const p = volume.arrays.find(array => array.name === 'p')!
    const surface = extractIsoSurface(volume, p, 3.5)

    expect(surface.isoValue).toBe(3.5)
    expect(surface.positions.length).toBe(18)
    expect(surface.values.every(value => Math.abs(value - 3.5) < 1e-6)).toBe(true)
  })

  it('colora con un secondo campo quando richiesto', () => {
    const volume = parseVtu(VTU)
    const p = volume.arrays.find(array => array.name === 'p')!
    const u = volume.arrays.find(array => array.name === 'U')!
    const surface = extractIsoSurface(volume, p, 3.5, u)

    expect(surface.values.length).toBe(surface.positions.length / 3)
    expect(surface.values.every(value => Math.abs(value - 10) < 1e-6)).toBe(true)
  })
})

describe('extractStreamlines', () => {
  it('integra un campo uniforme in linee rette lungo x', () => {
    const volume = parseVtu(VTU)
    const u = volume.arrays.find(array => array.name === 'U')!
    const streamlines = extractStreamlines(volume, u, { seedCount: 4 })

    expect(streamlines.positions.length).toBeGreaterThan(0)
    expect(streamlines.positions.length % 6).toBe(0)
    // Velocita' costante: il colore di ogni vertice e' 10.
    expect(streamlines.values.every(value => Math.abs(value - 10) < 1e-6)).toBe(true)

    // Tutte le linee si muovono nella direzione +x.
    for (let i = 0; i < streamlines.positions.length; i += 6) {
      expect(streamlines.positions[i + 3]).toBeGreaterThan(streamlines.positions[i])
    }
  })
})

describe('volumeBounds', () => {
  it('restituisce il box del volume', () => {
    const bounds = volumeBounds(parseVtu(VTU))
    expect(bounds.min).toEqual([0, 0, 0])
    expect(bounds.max).toEqual([1, 1, 1])
  })
})

describe('colorRange', () => {
  const values = new Float32Array(Array.from({ length: 101 }, (_, i) => i))

  it('il range completo usa gli estremi', () => {
    expect(valueRange(values)).toEqual([0, 100])
    expect(colorRange(values, 'full')).toEqual([0, 100])
  })

  it('il 2-98% scarta le code', () => {
    expect(percentileRange(values)).toEqual([2, 98])
    expect(colorRange(values, 'percentile')).toEqual([2, 98])
  })

  it('un campo uniforme non divide per zero', () => {
    const flat = new Float32Array([5, 5, 5])
    expect(percentileRange(flat)).toEqual([5, 5])
    expect(normalize(5, [5, 5])).toBe(0.5)
  })

  it('ignora NaN e infiniti', () => {
    const dirty = new Float32Array([Number.NaN, 1, Infinity, 3])
    expect(valueRange(dirty)).toEqual([1, 3])
    expect(normalize(10, [0, 5])).toBe(1)
  })
})
