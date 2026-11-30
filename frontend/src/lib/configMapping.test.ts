import { describe, expect, it } from 'vitest'

import {
  ConfigMappingError,
  buildCaseConfig,
  configToWizard,
  mapBoundaryConditions,
  mapMeshSettings,
  mapPhysicsConfig,
  recommendedSolver,
} from './configMapping'
import type { BoundaryCondition } from '@/types/boundaryConditions'
import type { MeshSettings } from '@/types/mesh'
import type { PhysicsConfig } from '@/types/physics'

const physics: PhysicsConfig = {
  analysisType: 'steady',
  compressibility: 'incompressible',
  thermal: 'isothermal',
  turbulenceModel: 'kOmegaSST',
  solver: 'simpleFoam',
  materialId: 'air',
  temperature: 300,
  gravity: [0, 0, -9.81],
}

const mesh: MeshSettings = {
  meshType: 'snappyHexMesh',
  cfmeshDomain: 'internal',
  globalSize: 0.1,
  surfaceRefinement: 2,
  volumeRefinement: 1,
  boundaryLayers: 3,
  firstLayerThickness: 0.001,
  growthRatio: 1.2,
  processors: 2,
  domainMin: [-1, -1, -1],
  domainMax: [5, 1, 1],
  cells: [60, 20, 20],
  locationInMesh: [-0.9, -0.9, -0.9],
  refinementDistances: [{ distance: 0.2, level: 2 }],
  refinementBoxes: [],
  minCellSize: null,
  domainUpstream: 1,
  domainDownstream: 3,
  domainLateral: 1,
  domainVertical: 1,
}

describe('mesh mapping cfMesh', () => {
  const cfmesh: MeshSettings = {
    ...mesh,
    meshType: 'cfMesh',
    cfmeshDomain: 'external',
    minCellSize: 0.002,
  }

  it('manda max/min cell size solo per cfMesh', () => {
    const mapped = mapMeshSettings(cfmesh, 'car.stl')
    expect(mapped.max_cell_size).toBe(0.1)
    expect(mapped.min_cell_size).toBe(0.002)

    // snappyHexMesh non ha minCellSize: il campo resta null invece di
    // arrivare al generatore come se fosse una scelta dell'utente.
    expect(mapMeshSettings(mesh, 'car.stl').min_cell_size).toBeNull()
  })

  it('rilegge minCellSize dalla config salvata', () => {
    const hydrated = configToWizard({ mesh: mapMeshSettings(cfmesh, 'car.stl') })
    expect(hydrated?.meshSettings.minCellSize).toBe(0.002)
  })
})

function bc(overrides: Partial<BoundaryCondition>): BoundaryCondition {
  return {
    id: overrides.id ?? 'bc',
    name: overrides.name ?? 'BC',
    patchName: overrides.patchName ?? 'inlet',
    type: overrides.type ?? 'velocityInlet',
    parameters: overrides.parameters ?? {},
    faceIds: [],
    color: '#000000',
    valid: true,
    errors: [],
  }
}

const boundaries: BoundaryCondition[] = [
  bc({ id: 'inlet', name: 'Inlet', patchName: 'inlet', type: 'velocityInlet', parameters: { velocity: [12, 0, 0] } }),
  bc({ id: 'outlet', name: 'Outlet', patchName: 'outlet', type: 'pressureOutlet', parameters: { pressure: 0 } }),
  bc({ id: 'walls', name: 'Walls', patchName: 'walls', type: 'wall' }),
  bc({ id: 'car', name: 'Car', patchName: 'car', type: 'noSlipWall' }),
]

describe('wizard -> backend mapping', () => {
  it('sends the selected STL and location_in_mesh', () => {
    const config = buildCaseConfig({ physics, mesh, boundaries, stlFileName: 'car.stl' })

    expect(config.mesh.stl_file).toBe('car.stl')
    expect(config.mesh.location_in_mesh).toEqual([-0.9, -0.9, -0.9])
    expect(config.mesh.mesh_type).toBe('snappyHexMesh')
    expect(config.boundaries).toHaveLength(4)
  })

  it('refuses snappyHexMesh without a geometry instead of generating a broken case', () => {
    expect(() => buildCaseConfig({ physics, mesh, boundaries, stlFileName: null }))
      .toThrow(ConfigMappingError)
  })

  it('maps k-epsilon to a backend turbulence model', () => {
    const mapped = mapPhysicsConfig({ ...physics, turbulenceModel: 'kEpsilon' })
    expect(mapped.turbulence).toBe('kEpsilon')
    expect(mapped.laminar).toBe(false)
  })

  it('keeps topology patches consistent across fields', () => {
    const [symmetry] = mapBoundaryConditions([bc({ type: 'symmetry', patchName: 'sym' })])
    expect(symmetry.patch_type).toBe('symmetry')
    expect(symmetry.U_type).toBe('symmetry')
    expect(symmetry.p_type).toBe('symmetry')
  })

  it('derives the solver from the physical choices', () => {
    expect(recommendedSolver({ ...physics, analysisType: 'transient' })).toBe('pimpleFoam')
    expect(recommendedSolver({ ...physics, thermal: 'heatTransfer' })).toBe('buoyantSimpleFoam')
    expect(recommendedSolver({ ...physics, compressibility: 'compressible', analysisType: 'transient' }))
      .toBe('rhoPimpleFoam')
  })

  it('maps cfMesh to meshDict settings instead of rejecting it', () => {
    const mapped = mapMeshSettings({ ...mesh, meshType: 'cfMesh', globalSize: 0.05 }, 'car.stl')

    expect(mapped.mesh_type).toBe('cfMesh')
    expect(mapped.max_cell_size).toBeCloseTo(0.05, 10)
    expect(mapped.stl_file).toBe('car.stl')
  })

  it('requires a geometry for cfMesh like snappyHexMesh', () => {
    expect(() => mapMeshSettings({ ...mesh, meshType: 'cfMesh' }, null))
      .toThrow(ConfigMappingError)
  })
})

describe('backend -> wizard hydration', () => {
  it('round-trips mesh, STL and boundary conditions', () => {
    const config = buildCaseConfig({ physics, mesh, boundaries, stlFileName: 'car.stl' })
    const hydrated = configToWizard(config)

    expect(hydrated).not.toBeNull()
    expect(hydrated!.stlFileName).toBe('car.stl')
    expect(hydrated!.meshSettings.meshType).toBe('snappyHexMesh')
    expect(hydrated!.meshSettings.locationInMesh).toEqual([-0.9, -0.9, -0.9])
    expect(hydrated!.meshSettings.refinementDistances).toEqual([{ distance: 0.2, level: 2 }])
    expect(hydrated!.boundaryConditions).toHaveLength(4)
    expect(hydrated!.boundaryConditions.map(b => b.patchName).sort())
      .toEqual(['car', 'inlet', 'outlet', 'walls'])
    expect(hydrated!.boundaryConditions.find(b => b.patchName === 'inlet')!.type)
      .toBe('velocityInlet')
    expect(hydrated!.boundaryConditions.find(b => b.patchName === 'walls')!.type)
      .toBe('noSlipWall')
  })

  it('restores analysis type and compressibility from the solver', () => {
    const config = buildCaseConfig({
      physics: { ...physics, analysisType: 'transient', compressibility: 'compressible', solver: 'rhoPimpleFoam' },
      mesh,
      boundaries,
      stlFileName: 'car.stl',
    })

    const hydrated = configToWizard(config)!
    expect(hydrated.physicsConfig.solver).toBe('rhoPimpleFoam')
    expect(hydrated.physicsConfig.analysisType).toBe('transient')
    expect(hydrated.physicsConfig.compressibility).toBe('compressible')
  })

  it('returns null for an empty config', () => {
    expect(configToWizard({})).toBeNull()
    expect(configToWizard(null)).toBeNull()
  })
})
