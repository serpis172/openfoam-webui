// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { availablePatches } from '@/lib/availablePatches'
import { getPatchRules, setPatchRules } from '@/api/meta'
import { defaultMeshSettings } from '@/stores/wizardStore'
import type { MeshSettings } from '@/types/mesh'

const base: MeshSettings = { ...defaultMeshSettings, meshType: 'blockMesh' }

// Stessa matrice di backend/tests/test_phase17c.py: backend e frontend devono
// restituire le stesse patch per ogni combinazione.
const MATRIX: [Partial<MeshSettings>, string | null, string[]][] = [
  [{ meshType: 'blockMesh' }, null, ['inlet', 'outlet', 'walls']],
  [{ meshType: 'blockMesh', dimension: '2d' }, null, ['back', 'front', 'inlet', 'outlet', 'walls']],
  [{ meshType: 'blockMesh', dimension: 'wedge' }, null, ['back', 'front', 'inlet', 'outlet', 'walls']],
  [{ meshType: 'snappyHexMesh' }, 'car.stl', ['car', 'inlet', 'outlet', 'walls']],
  [{ meshType: 'cfMesh', cfmeshDomain: 'internal' }, 'car.stl', ['car', 'inlet', 'outlet', 'walls']],
  [{ meshType: 'cfMesh', cfmeshDomain: 'external' }, 'car.stl', ['inlet', 'outlet', 'walls']],
]

afterEach(() => setPatchRules(null))

describe('Fase C4 — patch_rules da /api/meta', () => {
  it('default locale allineato al backend', () => {
    expect(getPatchRules()).toEqual({
      base: ['inlet', 'outlet', 'walls'],
      two_d: ['front', 'back'],
      stl_meshers: ['snappyHexMesh', 'cfMesh'],
    })
  })

  it.each(MATRIX)('parità matrice backend/frontend %o', (overrides, stl, expected) => {
    expect(availablePatches({ ...base, ...overrides }, stl)).toEqual(expected)
  })

  it('usa le regole ricevute da /api/meta invece di quelle locali', () => {
    setPatchRules({ base: ['inlet', 'custom'], two_d: ['sideA', 'sideB'], stl_meshers: ['customMesher'] })
    expect(availablePatches({ ...base, dimension: '2d' }, null)).toEqual(['custom', 'inlet', 'sideA', 'sideB'])
    expect(availablePatches({ ...base, meshType: 'snappyHexMesh' }, 'car.stl')).toEqual(['custom', 'inlet'])
  })
})
