import { describe, expect, it } from 'vitest'
import { defaultPhysicsConfig } from '@/stores/wizardStore'
import { mapPhysicsConfig } from '@/lib/configMapping'
import { ERROR_MESSAGES, translateErrorCode } from '@/lib/apiErrors'

describe('Fase A 17° ciclo', () => {
  it('mappa i parametri multifase di interFoam in snake_case', () => {
    const cfg = mapPhysicsConfig({
      ...defaultPhysicsConfig,
      solver: 'interFoam',
      multiphase: true,
      rho2: 998,
      nu2: 1e-6,
      surfaceTension: 0.072,
      initialAlpha: 0.3,
    })
    expect(cfg).toMatchObject({
      solver: 'interFoam',
      rho2: 998,
      nu2: 1e-6,
      surface_tension: 0.072,
      initial_alpha: 0.3,
    })
    // per i solver monofase i quattro campi non vengono inviati
    const single = mapPhysicsConfig({ ...defaultPhysicsConfig, solver: 'simpleFoam' })
    expect(single).not.toHaveProperty('rho2')
    expect(single).not.toHaveProperty('surface_tension')
  })

  it('traduce in IT e EN tutti i codici errore principali', () => {
    for (const code of ['case.busy', 'geometry.extension', 'forces.invalid_reference', 'run.archive_missing', 'template.invalid']) {
      expect(ERROR_MESSAGES[code].it.length).toBeGreaterThan(0)
      expect(ERROR_MESSAGES[code].en.length).toBeGreaterThan(0)
      expect(translateErrorCode(code, 'en')).toBe(ERROR_MESSAGES[code].en)
    }
  })
})
