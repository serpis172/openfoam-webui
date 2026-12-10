import { describe, it, expect } from 'vitest'
import { baseCellSize, cellSizeAtLevel, estimateCellCount } from '@/lib/meshEstimate'
import type { MeshSettings } from '@/types/mesh'

const baseMesh: MeshSettings = {
  meshType: 'blockMesh',
  globalSize: 0.1,
  surfaceRefinement: 3,
  volumeRefinement: 2,
  boundaryLayers: 3,
  firstLayerThickness: 0.001,
  growthRatio: 1.2,
  processors: 4,
  locationInMesh: [-0.8, -0.8, 0.8],
  domainMin: [0, 0, 0],
  domainMax: [1, 1, 1],
  cells: [10, 10, 10],
  refinementDistances: [],
  refinementBoxes: [],
}

describe('baseCellSize', () => {
  it('computes span/cells per axis', () => {
    expect(baseCellSize(baseMesh)).toEqual([0.1, 0.1, 0.1])
  })
  it('returns 0 when cells <= 0', () => {
    const m = { ...baseMesh, cells: [0, 10, 10] as [number, number, number] }
    expect(baseCellSize(m)[0]).toBe(0)
  })
})

describe('cellSizeAtLevel', () => {
  it('halves per level', () => {
    expect(cellSizeAtLevel(1, 0)).toBe(1)
    expect(cellSizeAtLevel(1, 1)).toBe(0.5)
    expect(cellSizeAtLevel(1, 2)).toBe(0.25)
  })
})

describe('estimateCellCount', () => {
  it('returns equal base for blockMesh', () => {
    const r = estimateCellCount(baseMesh)
    expect(r.base).toBe(1000)
    expect(r.withRefinement).toBe(1000)
  })
  it('estimates refined cells for snappyHexMesh', () => {
    const m: MeshSettings = { ...baseMesh, meshType: 'snappyHexMesh', surfaceRefinement: 2, refinementBoxes: [{ name: 'b', min: [0,0,0], max: [0.5,0.5,0.5], level: 2 }] }
    const r = estimateCellCount(m)
    expect(r.base).toBe(1000)
    expect(r.withRefinement).toBeGreaterThan(0)
  })
})