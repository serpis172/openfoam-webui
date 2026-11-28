import { describe, expect, it } from 'vitest'
import { AERO_ASSUMPTIONS, estimateAero } from './aeroEstimates'

// Aria a 15 °C: nu = 1.5e-5 m²/s.
const AIR_NU = 1.5e-5

describe('estimateAero', () => {
  it('calcola il Reynolds e stima la prima cella per y+ = 1', () => {
    const estimate = estimateAero({ velocity: 10, length: 1, nu: AIR_NU })!

    expect(estimate.reynolds).toBeCloseTo(666666.7, 0)
    expect(estimate.regime).toBe('turbulent')
    expect(estimate.wallEstimateApplicable).toBe(true)
    // Lastra piana: uTau ~ 0.3 m/s, quindi y(y+=1) ~ 0.05 mm.
    const firstYPlus1 = estimate.firstLayerYPlus1!
    expect(firstYPlus1 * 1e3).toBeGreaterThan(0.03)
    expect(firstYPlus1 * 1e3).toBeLessThan(0.08)
    expect(estimate.firstLayerYPlus30).toBeCloseTo(firstYPlus1 * 30, 10)
  })

  it('rispetta la lunghezza di riferimento scelta (non un 1 m fisso)', () => {
    const short = estimateAero({ velocity: 10, length: 0.2, nu: AIR_NU })!
    const long = estimateAero({ velocity: 10, length: 2, nu: AIR_NU })!

    expect(long.reynolds / short.reynolds).toBeCloseTo(10, 6)
  })

  it('in laminare non inventa un y+ con correlazione turbolenta', () => {
    const estimate = estimateAero({ velocity: 0.01, length: 0.01, nu: AIR_NU })!

    expect(estimate.reynolds).toBeLessThan(2300)
    expect(estimate.regime).toBe('laminar')
    expect(estimate.wallEstimateApplicable).toBe(false)
    expect(estimate.firstLayerYPlus1).toBeNull()
    expect(estimate.firstLayerYPlus30).toBeNull()
    expect(estimate.frictionVelocity).toBeNull()
    expect(estimate.advice).toContain('laminare')
  })

  it('classifica la transizione e mantiene la stima, dichiarandola grossolana', () => {
    const estimate = estimateAero({ velocity: 1, length: 1, nu: AIR_NU })!
    expect(estimate.regime).toBe('transitional')
    expect(estimate.firstLayerYPlus1).not.toBeNull()
    expect(estimate.advice).toContain('grossolana')
  })

  it('restituisce null invece di NaN quando i dati non bastano', () => {
    expect(estimateAero({ velocity: 0, length: 1, nu: AIR_NU })).toBeNull()
    expect(estimateAero({ velocity: 10, length: 1, nu: 0 })).toBeNull()
  })

  it('dichiara le ipotesi della correlazione', () => {
    expect(AERO_ASSUMPTIONS.length).toBeGreaterThanOrEqual(3)
    expect(AERO_ASSUMPTIONS.join(' ').toLowerCase()).toContain('lastra piana')
  })
})
