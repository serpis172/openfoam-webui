import { describe, expect, it } from 'vitest'
import { estimateAero } from './aeroEstimates'

// Aria a 15 °C: nu = 1.5e-5 m²/s.
const AIR_NU = 1.5e-5

describe('estimateAero', () => {
  it('calcola il Reynolds e stima la prima cella per y+ = 1', () => {
    const estimate = estimateAero({ velocity: 10, length: 1, nu: AIR_NU })!

    expect(estimate.reynolds).toBeCloseTo(666666.7, 0)
    expect(estimate.regime).toBe('turbulent')
    // Lastra piana: uTau ~ 0.3 m/s, quindi y(y+=1) ~ 0.05 mm.
    expect(estimate.firstLayerYPlus1 * 1e3).toBeGreaterThan(0.03)
    expect(estimate.firstLayerYPlus1 * 1e3).toBeLessThan(0.08)
    expect(estimate.firstLayerYPlus30).toBeCloseTo(estimate.firstLayerYPlus1 * 30, 10)
  })

  it('riconosce un regime laminare e non suggerisce wall function', () => {
    const estimate = estimateAero({ velocity: 0.01, length: 0.01, nu: AIR_NU })!

    expect(estimate.reynolds).toBeLessThan(2300)
    expect(estimate.regime).toBe('laminar')
    expect(estimate.advice).toContain('laminare')
  })

  it('classifica la transizione', () => {
    const estimate = estimateAero({ velocity: 1, length: 1, nu: AIR_NU })!
    expect(estimate.regime).toBe('transitional')
  })

  it('restituisce null invece di NaN quando i dati non bastano', () => {
    expect(estimateAero({ velocity: 0, length: 1, nu: AIR_NU })).toBeNull()
    expect(estimateAero({ velocity: 10, length: 1, nu: 0 })).toBeNull()
  })
})
