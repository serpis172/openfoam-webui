import { describe, expect, it } from 'vitest'
import { defaultMeshSettings } from '@/stores/wizardStore'
import { availablePatches, defaultBoundaryConditions } from '@/lib/availablePatches'
import type { MeshSettings } from '@/types/mesh'

describe('availablePatches', () => {
  it('blockMesh -> inlet, outlet, walls', () => {
    const m: MeshSettings = { ...defaultMeshSettings, meshType: 'blockMesh' }
    expect(availablePatches(m)).toEqual(['inlet', 'outlet', 'walls'])
  })
  it('snappy/cfMesh -> + stem STL', () => {
    const m: MeshSettings = { ...defaultMeshSettings, meshType: 'snappyHexMesh' }
    expect(availablePatches(m, 'car.stl')).toEqual(['car', 'inlet', 'outlet', 'walls'])
  })
  it('cfMesh external -> no stem', () => {
    const m: MeshSettings = { ...defaultMeshSettings, meshType: 'cfMesh', cfmeshDomain: 'external' }
    expect(availablePatches(m, 'car.stl')).toEqual(['inlet', 'outlet', 'walls'])
  })
  it('2D blockMesh -> aggiunge front e back', () => {
    const m: MeshSettings = { ...defaultMeshSettings, meshType: 'blockMesh', dimension: '2d' }
    expect(availablePatches(m)).toEqual(['back', 'front', 'inlet', 'outlet', 'walls'])
  })
  it('wedge blockMesh -> aggiunge front e back', () => {
    const m: MeshSettings = { ...defaultMeshSettings, meshType: 'blockMesh', dimension: 'wedge' }
    expect(availablePatches(m)).toEqual(['back', 'front', 'inlet', 'outlet', 'walls'])
  })
})

describe('defaultBoundaryConditions', () => {
  it('produce inlet/outlet/walls', () => {
    const m: MeshSettings = { ...defaultMeshSettings, meshType: 'blockMesh' }
    const bcs = defaultBoundaryConditions(m)
    expect(bcs.map((b) => b.patchName)).toEqual(['inlet', 'outlet', 'walls'])
  })
  it('snappy adds stl stem as wall', () => {
    const m: MeshSettings = { ...defaultMeshSettings, meshType: 'snappyHexMesh' }
    const bcs = defaultBoundaryConditions(m, 'car.stl')
    expect(bcs.map((b) => b.patchName)).toContain('car')
  })
  it('2D crea front e back come empty', () => {
    const m: MeshSettings = { ...defaultMeshSettings, meshType: 'blockMesh', dimension: '2d' }
    const bcs = defaultBoundaryConditions(m)
    expect(bcs.find((b) => b.patchName === 'front')?.type).toBe('empty')
    expect(bcs.find((b) => b.patchName === 'back')?.type).toBe('empty')
  })
  it('wedge crea front e back come wedge', () => {
    const m: MeshSettings = { ...defaultMeshSettings, meshType: 'blockMesh', dimension: 'wedge' }
    const bcs = defaultBoundaryConditions(m)
    expect(bcs.find((b) => b.patchName === 'front')?.type).toBe('wedge')
    expect(bcs.find((b) => b.patchName === 'back')?.type).toBe('wedge')
  })
})
