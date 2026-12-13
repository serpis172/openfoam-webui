import { describe, expect, it } from 'vitest'
import { buildCaseConfig } from '@/lib/configMapping'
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
