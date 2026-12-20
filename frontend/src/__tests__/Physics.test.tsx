// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { PhysicsPage } from '@/features/physics/PhysicsPage'
import { PhysicsWizard } from '@/features/physics/PhysicsWizard'
import { MaterialSelector } from '@/features/physics/MaterialSelector'
import { SolverRecommendation } from '@/features/physics/SolverRecommendation'
import { useWizardStore } from '@/stores/wizardStore'

describe('PhysicsWizard', () => {
  beforeEach(() => useWizardStore.getState().reset())
  afterEach(cleanup)

  it('cambia tipo analisi, comprimibilità e turbolenza', () => {
    render(<PhysicsWizard />)

    fireEvent.click(screen.getByText('Transient'))
    expect(useWizardStore.getState().physicsConfig.analysisType).toBe('transient')

    fireEvent.click(screen.getByText('Steady'))
    expect(useWizardStore.getState().physicsConfig.analysisType).toBe('steady')

    fireEvent.click(screen.getByText('Incomprimibile'))
    expect(useWizardStore.getState().physicsConfig.compressibility).toBe('incompressible')

    fireEvent.click(screen.getByText('Heat Transfer'))
    expect(useWizardStore.getState().physicsConfig.thermal).toBe('heatTransfer')
    fireEvent.click(screen.getByText('Isotermo'))

    fireEvent.click(screen.getByText('k-ω SST'))
    expect(useWizardStore.getState().physicsConfig.turbulenceModel).toBe('kOmegaSST')

    fireEvent.click(screen.getByText('Comprimibile'))
    expect(useWizardStore.getState().physicsConfig.compressibility).toBe('compressible')
    expect(screen.getByText('Pressione di riferimento (sovrapressione) [Pa]')).toBeTruthy()
    expect(screen.getByText(/101325 Pa/)).toBeTruthy()

    fireEvent.click(screen.getByText('k-ε'))
    expect(useWizardStore.getState().physicsConfig.turbulenceModel).toBe('kEpsilon')

    fireEvent.click(screen.getByText('Spalart-Allmaras'))
    expect(useWizardStore.getState().physicsConfig.turbulenceModel).toBe('SpalartAllmaras')

    fireEvent.click(screen.getByText('Laminare'))
    expect(useWizardStore.getState().physicsConfig.turbulenceModel).toBe('laminar')

    fireEvent.click(screen.getByText('LES (WALE)'))
    expect(useWizardStore.getState().physicsConfig.turbulenceModel).toBe('LES')
    fireEvent.click(screen.getByText('DES (k-ω SST)'))
    expect(useWizardStore.getState().physicsConfig.turbulenceModel).toBe('DES')
  })

  it('attiva interFoam con i parametri della seconda fase', () => {
    const { container } = render(<PhysicsWizard />)

    fireEvent.click(screen.getByText('Multifase (interFoam)'))
    expect(useWizardStore.getState().physicsConfig).toMatchObject({
      multiphase: true,
      solver: 'interFoam',
    })

    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="number"]')
    expect(inputs.length).toBe(4)
    fireEvent.change(inputs[0], { target: { value: '998' } })
    fireEvent.change(inputs[2], { target: { value: '0.072' } })
    expect(useWizardStore.getState().physicsConfig.rho2).toBe(998)
    expect(useWizardStore.getState().physicsConfig.surfaceTension).toBe(0.072)

    fireEvent.click(screen.getByText('Multifase (interFoam)'))
    expect(useWizardStore.getState().physicsConfig).toMatchObject({
      multiphase: false,
      solver: 'simpleFoam',
    })
  })

  it('accetta pressione e temperatura come numeri', () => {
    useWizardStore.getState().setPhysicsConfig({ compressibility: 'compressible', thermal: 'heatTransfer' })
    const { container } = render(<PhysicsWizard />)

    const pressure = container.querySelectorAll<HTMLInputElement>('input[type="number"]')[0]
    fireEvent.change(pressure, { target: { value: '500' } })
    expect(useWizardStore.getState().physicsConfig.pressure).toBe(500)

    const temperature = container.querySelectorAll<HTMLInputElement>('input[type="number"]')[1]
    fireEvent.change(temperature, { target: { value: '320' } })
    expect(useWizardStore.getState().physicsConfig.temperature).toBe(320)
  })

  it('avvisa se lo scambio termico usa un fluido diverso dall\'aria e salva la gravità', () => {
    useWizardStore.getState().setPhysicsConfig({ thermal: 'heatTransfer', materialId: 'water' })
    const { container } = render(<PhysicsWizard />)

    expect(screen.getByText(/lo scambio termico qui è supportato solo con Aria/)).toBeTruthy()

    const gravity = container.querySelector('select') as HTMLSelectElement
    fireEvent.change(gravity, { target: { value: '0,-9.81,0' } })
    expect(useWizardStore.getState().physicsConfig.gravity).toEqual([0, -9.81, 0])

    fireEvent.click(screen.getByText('Isotermo'))
    expect(useWizardStore.getState().physicsConfig.thermal).toBe('isothermal')
  })
})

describe('MaterialSelector', () => {
  beforeEach(() => useWizardStore.getState().reset())
  afterEach(cleanup)

  it('filtra i materiali e salva la scelta', () => {
    const { container } = render(<MaterialSelector />)

    expect(container.textContent).toContain('Olio')

    fireEvent.change(screen.getByPlaceholderText('Cerca materiale...'), { target: { value: 'acq' } })
    expect(container.textContent).toContain('Acqua')
    expect(container.textContent).not.toContain('Olio')

    fireEvent.click(screen.getByText('Acqua'))
    expect(useWizardStore.getState().physicsConfig.materialId).toBe('water')
  })
})

describe('SolverRecommendation', () => {
  beforeEach(() => useWizardStore.getState().reset())
  afterEach(cleanup)

  it('consiglia il solver in base alla configurazione', () => {
    const { container, rerender } = render(<SolverRecommendation />)
    expect(container.textContent).toContain('simpleFoam')
    expect(container.textContent).toContain('Solver steady-state per flussi incomprimibili turbolenti')

    useWizardStore.getState().setPhysicsConfig({ analysisType: 'transient' })
    rerender(<SolverRecommendation />)
    expect(container.textContent).toContain('pimpleFoam')

    useWizardStore.getState().setPhysicsConfig({ compressibility: 'compressible' })
    rerender(<SolverRecommendation />)
    expect(container.textContent).toContain('rhoPimpleFoam')
    expect(useWizardStore.getState().physicsConfig.solver).toBe('rhoPimpleFoam')

    useWizardStore.getState().setPhysicsConfig({ compressibility: 'incompressible', analysisType: 'steady', thermal: 'heatTransfer' })
    rerender(<SolverRecommendation />)
    expect(container.textContent).toContain('buoyantSimpleFoam')

    useWizardStore.getState().setPhysicsConfig({ analysisType: 'transient' })
    rerender(<SolverRecommendation />)
    expect(container.textContent).toContain('buoyantPimpleFoam')

    useWizardStore.getState().setPhysicsConfig({ compressibility: 'compressible', analysisType: 'steady' })
    rerender(<SolverRecommendation />)
    expect(container.textContent).toContain('rhoSimpleFoam')
    expect(container.textContent).toContain('Solver steady-state per flussi comprimibili')
  })

  it('consiglia interFoam quando il flusso è bifase', () => {
    useWizardStore.getState().setPhysicsConfig({ multiphase: true })
    const { container } = render(<SolverRecommendation />)

    expect(container.textContent).toContain('interFoam')
    expect(container.textContent).toContain('Solver bifase')
    expect(useWizardStore.getState().physicsConfig.solver).toBe('interFoam')
  })

  it('mostra Reynolds e y+ stimati e salva i valori di riferimento', () => {
    const { container } = render(<SolverRecommendation />)

    expect(container.textContent).toContain('6.67e+5')
    expect(container.textContent).toContain('Turbolento')
    expect(container.textContent).toContain('Prima cella (y+ = 1):')

    const velocity = container.querySelectorAll<HTMLInputElement>('input[type="number"]')[0]
    fireEvent.change(velocity, { target: { value: '25' } })
    expect(useWizardStore.getState().physicsConfig.referenceValues?.velocity).toBe(25)

    const length = container.querySelectorAll<HTMLInputElement>('input[type="number"]')[1]
    fireEvent.change(length, { target: { value: '2' } })
    expect(useWizardStore.getState().physicsConfig.referenceValues?.length).toBe(2)

    const viscosity = container.querySelectorAll<HTMLInputElement>('input[type="number"]')[2]
    fireEvent.change(viscosity, { target: { value: '0.00002' } })
    expect(useWizardStore.getState().physicsConfig.referenceValues?.viscosity).toBe(0.00002)
  })

  it('con velocità zero spiega che la stima non è disponibile', () => {
    useWizardStore.getState().setPhysicsConfig({ referenceValues: { velocity: 0, length: 1, density: 1.225, viscosity: 1.5e-5 } })
    render(<SolverRecommendation />)

    expect(screen.getByText(/Stima non disponibile/)).toBeTruthy()
  })

  it('in regime laminare non mostra la stima della prima cella', () => {
    useWizardStore.getState().setPhysicsConfig({ referenceValues: { velocity: 0.01, length: 1, density: 1.225, viscosity: 1.5e-5 } })
    const { container } = render(<SolverRecommendation />)

    expect(container.textContent).toContain('Laminare')
    expect(container.textContent).toContain('in regime laminare non è applicabile')
  })
})

describe('PhysicsPage', () => {
  afterEach(cleanup)

  it('monta wizard, materiali e solver consigliato', () => {
    const { container } = render(<PhysicsPage />)

    expect(screen.getByText('Fisica')).toBeTruthy()
    expect(screen.getByText('Configurazione Fisica')).toBeTruthy()
    expect(screen.getByText('Materiale')).toBeTruthy()
    expect(container.textContent).toContain('Solver Raccomandato')
  })
})
