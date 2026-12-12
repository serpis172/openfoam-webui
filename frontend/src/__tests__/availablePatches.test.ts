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
})
