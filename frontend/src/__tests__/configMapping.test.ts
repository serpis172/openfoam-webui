import { describe, expect, it } from 'vitest'
import {
  ConfigMappingError,
  buildCaseConfig,
  mapBoundaryConditions,
  mapMeshSettings,
  mapPhysicsConfig,
} from '@/lib/configMapping'
import { defaultMeshSettings, defaultPhysicsConfig, defaultRunSettings, useWizardStore } from '@/stores/wizardStore'

const base = { mesh: { ...defaultMeshSettings, meshType: 'snappyHexMesh' as const }, physics: defaultPhysicsConfig, boundaries: [{ id: 'b1', name: 'Inlet', patchName: 'inlet', type: 'velocityInlet' as any, parameters: { velocity: [10, 0, 0] }, faceIds: [], color: '#60a5fa', valid: true, errors: [] }], stlFileName: 'auto.stl' }

describe('buildCaseConfig', () => {
  it('usa il seed scelto dall utente e non (0,0,0)', () => {
    const cfg: any = buildCaseConfig({ ...base, mesh: { ...base.mesh, locationInMesh: [-3, 0.5, 1] } })
    expect(cfg.mesh.location_in_mesh).toEqual([-3, 0.5, 1])
  })
  it('con blockMesh il 2D aggiunge i patch front e back vuoti', () => {
    const cfg: any = buildCaseConfig({ ...base, mesh: { ...base.mesh, meshType: 'blockMesh', dimension: '2d' } })
    const names = cfg.boundaries.map((b: any) => b.name)
    expect(cfg.mesh.dimension).toBe('2d')
    expect(names).toContain('front')
    expect(names).toContain('back')
    const front = cfg.boundaries.find((b: any) => b.name === 'front')
    expect(front.patch_type).toBe('empty')
    expect(front.U_type).toBe('empty')
  })
  it('rifiuta il 2D con una mesh che non crea front/back', () => {
    expect(() => buildCaseConfig({ ...base, mesh: { ...base.mesh, dimension: '2d' } })).toThrow(
      /solo con blockMesh/,
    )
  })
  it('propaga i parametri di esecuzione', () => {
    const cfg: any = buildCaseConfig({ ...base, run: { ...defaultRunSettings, velocity: 42, endTime: 250, gpuExecutor: 'cuda', cleanStart: false } })
    expect(cfg.physics.velocity).toEqual([42, 0, 0])
    expect(cfg.physics.end_time).toBe(250)
    expect(cfg.run.gpu_executor).toBe('cuda')
    expect(cfg.run.clean_start).toBe(false)
  })
})

const wall = (over: Record<string, unknown> = {}) => ({
  id: 'w1', name: 'walls', patchName: 'walls', type: 'wall' as any,
  parameters: {}, faceIds: [], color: '#888888', valid: true, errors: [], ...over,
})

const bc = (type: string, parameters: Record<string, unknown> = {}, name = 'inlet') => ({
  id: name, name, patchName: name, type: type as any, parameters,
  faceIds: [], color: '#60a5fa', valid: true, errors: [],
})

describe('mapPhysicsConfig', () => {
  it('mappa il default semplice con i valori di riferimento', () => {
    const cfg = mapPhysicsConfig(defaultPhysicsConfig)
    expect(cfg.solver).toBe('simpleFoam')
    expect(cfg.turbulence).toBe('kOmegaSST')
    expect(cfg.laminar).toBe(false)
    expect(cfg.velocity).toEqual([10, 0, 0])
    expect(cfg.pressure).toBe(0)
    expect(cfg.temperature).toBe(300)
  })

  it('il laminare manda un modello segnaposto ma alza il flag', () => {
    const cfg = mapPhysicsConfig({ ...defaultPhysicsConfig, turbulenceModel: 'laminar' } as any)
    expect(cfg.laminar).toBe(true)
    expect(cfg.turbulence).toBe('kOmegaSST')
  })

  it('usa i valori di riferimento al posto di quelli del materiale', () => {
    const cfg = mapPhysicsConfig({
      ...defaultPhysicsConfig,
      referenceValues: { viscosity: 2e-5, density: 1.1 },
    } as any)
    expect(cfg.nu).toBe(2e-5)
    expect(cfg.rho).toBe(1.1)
  })

  it('rifiuta un solver fuori whitelist', () => {
    expect(() => mapPhysicsConfig({ ...defaultPhysicsConfig, solver: 'myFoam' } as any)).toThrow(
      /non supportato dal backend/,
    )
  })

  it('rifiuta un fluido liquido con un solver termico buoyant', () => {
    expect(() =>
      mapPhysicsConfig({ ...defaultPhysicsConfig, solver: 'buoyantSimpleFoam', materialId: 'water' } as any),
    ).toThrow(/solo Aria come fluido/)
  })

  it('mappa LES su WALE e DES su kOmegaSSTDES', () => {
    expect(mapPhysicsConfig({ ...defaultPhysicsConfig, turbulenceModel: 'LES' } as any).turbulence).toBe('WALE')
    expect(mapPhysicsConfig({ ...defaultPhysicsConfig, turbulenceModel: 'DES' } as any).turbulence).toBe('kOmegaSSTDES')
  })

  it('rifiuta un modello di turbolenza sconosciuto', () => {
    expect(() =>
      mapPhysicsConfig({ ...defaultPhysicsConfig, turbulenceModel: 'bogus' } as any),
    ).toThrow(ConfigMappingError)
  })
})

describe('mapMeshSettings', () => {
  it('passa stl, dominio, celle e raffinamenti', () => {
    const cfg = mapMeshSettings(
      {
        ...defaultMeshSettings,
        refinementDistances: [{ distance: 0.5, level: 2 }],
        refinementBoxes: [{ name: 'box', min: [0, 0, 0], max: [1, 1, 1], level: 3 }],
      } as any,
      'ala.stl',
    )
    expect(cfg.stl_file).toBe('ala.stl')
    expect(cfg.domain_min).toEqual(defaultMeshSettings.domainMin)
    expect(cfg.cells).toEqual(defaultMeshSettings.cells.map(Math.round))
    expect(cfg.refinement_distances).toEqual([{ distance: 0.5, level: 2 }])
    expect(cfg.refinement_boxes[0]).toEqual({ name: 'box', min: [0, 0, 0], max: [1, 1, 1], level: 3 })
  })

  it('cfMesh usa dominio interno e celle minime un ottavo della massima', () => {
    const cfg = mapMeshSettings({ ...defaultMeshSettings, meshType: 'cfMesh', globalSize: 0.4 } as any)
    expect(cfg.cfmesh_domain).toBe('internal')
    expect(cfg.max_cell_size).toBe(0.4)
    expect(cfg.min_cell_size).toBeCloseTo(0.05)
  })

  it('mappa la forma dominio e forza una sola cella in z nel 2D', () => {
    const cyl = mapMeshSettings(
      { ...defaultMeshSettings, meshType: 'blockMesh', domainShape: 'cylinder' } as any,
      'ala.stl',
    )
    expect(cyl.domain_shape).toBe('cylinder')
    const flat = mapMeshSettings(
      { ...defaultMeshSettings, meshType: 'blockMesh', dimension: '2d', cells: [20, 10, 20] } as any,
      'ala.stl',
    )
    expect(flat.cells).toEqual([20, 10, 1])
    expect(() =>
      mapMeshSettings({ ...defaultMeshSettings, dimension: '2d', domainShape: 'cylinder' } as any),
    ).toThrow(/solo con blockMesh in 3D/)
  })

  it('rifiuta il 2D senza blockMesh', () => {
    expect(() =>
      mapMeshSettings({ ...defaultMeshSettings, dimension: '2d', meshType: 'cfMesh' } as any),
    ).toThrow(/solo con blockMesh/)
  })

  it('accetta wedge con blockMesh e rifiuta wedge con cfMesh', () => {
    expect(mapMeshSettings({ ...defaultMeshSettings, dimension: 'wedge', meshType: 'blockMesh' } as any).dimension).toBe('wedge')
    expect(() =>
      mapMeshSettings({ ...defaultMeshSettings, dimension: 'wedge', meshType: 'cfMesh' } as any),
    ).toThrow(/solo con blockMesh/)
  })
})

describe('mapBoundaryConditions', () => {
  it('rifiuta una lista vuota', () => {
    expect(() => mapBoundaryConditions([])).toThrow(/Aggiungi le condizioni al contorno/)
  })

  it('rifiuta cyclic senza patch accoppiata', () => {
    expect(() => mapBoundaryConditions([bc('cyclic')])).toThrow(/non ancora supportato/)
  })

  it('mappa tipo, patch_type e valori per ogni BC', () => {
    const out = mapBoundaryConditions([
      bc('velocityInlet', { velocity: [3, 0, 0] }, 'inlet'),
      wall({ parameters: { temperatureType: 'fixedValue', temperature: 400 } }),
      bc('symmetry', {}, 'sym'),
      bc('empty', {}, 'front'),
      bc('wedge', {}, 'wedge1'),
      bc('movingWall', {}, 'rotor'),
      bc('tipo-ignoto', {}, 'altro'),
    ])

    expect(out[0]).toMatchObject({ name: 'inlet', patch_type: 'patch', U_type: 'fixedValue', U_value: [3, 0, 0] })
    expect(out[1]).toMatchObject({ patch_type: 'wall', U_type: 'noSlip', T_type: 'fixedValue', T_value: 400 })
    expect(out[2].patch_type).toBe('symmetry')
    expect(out[3].patch_type).toBe('empty')
    expect(out[4].patch_type).toBe('wedge')
    expect(out[5].U_type).toBe('movingWallVelocity')
    // tipo sconosciuto: zeroGradient prudente, non un crash
    expect(out[6].U_type).toBe('zeroGradient')
  })

  it('deriva k e omega da velocita, intensita e lunghezza', () => {
    const out = mapBoundaryConditions([bc('velocityInlet', { velocity: [10, 0, 0] })], {
      velocity: 10,
      length: 1,
      intensity: 0.05,
    })
    expect(out[0].k_value).toBeCloseTo(0.375)
    expect(out[0].omega_value).toBeCloseTo(1.118, 2)
  })
})

describe('buildCaseConfig function objects', () => {
  it('aggiunge forces sulle pareti quando l utente non ne configura', () => {
    const cfg: any = buildCaseConfig({ ...base, boundaries: [wall(), bc('velocityInlet')] })
    expect(cfg.function_objects).toHaveLength(1)
    expect(cfg.function_objects[0]).toMatchObject({ type: 'forces', patches: ['walls'] })
  })

  it('aggiunge wallHeatFlux per un solver termico', () => {
    const cfg: any = buildCaseConfig({
      ...base,
      physics: { ...defaultPhysicsConfig, solver: 'buoyantSimpleFoam' },
      boundaries: [wall(), bc('velocityInlet')],
    })
    expect(cfg.function_objects.map((f: any) => f.type)).toEqual(['forces', 'wallHeatFlux'])
  })

  it('non inventa function objects senza pareti', () => {
    const cfg: any = buildCaseConfig({ ...base, boundaries: [bc('velocityInlet')] })
    expect(cfg.function_objects).toEqual([])
  })

  it('rispetta i function objects configurati dall utente', () => {
    const cfg: any = buildCaseConfig({
      ...base,
      boundaries: [wall(), bc('velocityInlet')],
      functionObjects: [
        { type: 'probes', name: 'sonde', patches: [], fields: ['p'], probe_locations: [[1, 0, 0]] } as any,
      ],
    })
    expect(cfg.function_objects).toHaveLength(1)
    expect(cfg.function_objects[0]).toMatchObject({ type: 'probes', name: 'sonde' })
  })

  it('nel caso wedge aggiunge front/back di tipo wedge', () => {
    const cfg: any = buildCaseConfig({
      ...base,
      mesh: { ...base.mesh, meshType: 'blockMesh', dimension: 'wedge' },
      boundaries: [bc('velocityInlet'), bc('wall', {}, 'walls')],
    })
    const front = cfg.boundaries.find((b: any) => b.name === 'front')
    const back = cfg.boundaries.find((b: any) => b.name === 'back')
    expect(front.patch_type).toBe('wedge')
    expect(front.U_type).toBe('wedge')
    expect(front.p_type).toBe('wedge')
    expect(back.k_type).toBe('wedge')
  })

  it('nel caso 2D non duplica front/back se ci sono gia', () => {
    const cfg: any = buildCaseConfig({
      ...base,
      mesh: { ...base.mesh, meshType: 'blockMesh', dimension: '2d' },
      boundaries: [bc('velocityInlet'), bc('empty', {}, 'front'), bc('empty', {}, 'back')],
    })
    const faces = cfg.boundaries.filter((b: any) => b.name === 'front' || b.name === 'back')
    expect(faces).toHaveLength(2)
  })
})

describe('wizardStore', () => {
  it('hydrate completa i campi mancanti con i default e non innesca il salvataggio', () => {
    const before = useWizardStore.getState().revision
    useWizardStore.getState().hydrate({ geometryFileName: 'x.stl', meshSettings: { ...defaultMeshSettings, globalSize: 0.5 } })
    const s = useWizardStore.getState()
    expect(s.geometryFileName).toBe('x.stl')
    expect(s.meshSettings.globalSize).toBe(0.5)
    expect(s.runSettings).toEqual(defaultRunSettings)
    expect(s.hydrated).toBe(true)
    expect(s.revision).toBe(before)
  })
  it('una modifica utente incrementa revision, reset azzera lo stato', () => {
    const { setMeshSettings, reset } = useWizardStore.getState()
    const r = useWizardStore.getState().revision
    setMeshSettings({ globalSize: 0.9 })
    expect(useWizardStore.getState().revision).toBe(r + 1)
    reset()
    expect(useWizardStore.getState().meshSettings.globalSize).toBe(defaultMeshSettings.globalSize)
    expect(useWizardStore.getState().hydrated).toBe(false)
  })
})
