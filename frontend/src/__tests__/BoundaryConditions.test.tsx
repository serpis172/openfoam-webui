// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BoundaryConditionsPage } from '@/features/boundaryConditions/BoundaryConditionsPage'
import { BCPresets } from '@/features/boundaryConditions/BCPresets'
import { BCEditDialog, emptyBC } from '@/features/boundaryConditions/BCEditDialog'
import { useWizardStore } from '@/stores/wizardStore'
import { useViewportStore } from '@/stores/viewportStore'
import type { BoundaryCondition } from '@/types/boundaryConditions'

function bc(overrides: Partial<BoundaryCondition> = {}): BoundaryCondition {
  return { ...emptyBC('wall'), name: 'Pareti', patchName: 'walls', ...overrides }
}

describe('BoundaryConditionsPage', () => {
  beforeEach(() => useWizardStore.getState().reset())
  afterEach(cleanup)

  it('avvisa quando non ci sono condizioni al contorno', () => {
    const { container } = render(<BoundaryConditionsPage />)

    expect(screen.getByRole('alert').textContent).toContain('Nessuna condizione al contorno')
    expect(container.textContent).toContain('Nessuna boundary condition definita')
  })

  it('non offre cyclic finché non è configurabile la patch accoppiata', () => {
    render(<BoundaryConditionsPage />)
    expect(screen.queryByText(/cyclic/i)).toBeNull()

    fireEvent.click(screen.getByText('Aggiungi BC'))
    const dialog = document.querySelector('.fixed.inset-0') as HTMLElement
    expect(dialog.textContent).not.toMatch(/cyclic/i)
  })

  it('crea una BC dal selettore dei tipi', () => {
    const { container } = render(<BoundaryConditionsPage />)

    fireEvent.click(screen.getByRole('button', { name: /Wall Parete con no-slip/ }))
    expect(screen.getByText('Modifica Boundary Condition')).toBeTruthy()

    const dialog = document.querySelector('.fixed.inset-0') as HTMLElement
    fireEvent.change(dialog.querySelector('input')!, { target: { value: 'Parete test' } })
    const patchSelect = dialog.querySelectorAll('select')[0] as HTMLSelectElement
    fireEvent.change(patchSelect, { target: { value: 'walls' } })

    const save = screen.getByText('Salva').closest('button') as HTMLButtonElement
    expect(save.disabled).toBe(false)
    fireEvent.click(save)

    expect(useWizardStore.getState().boundaryConditions).toHaveLength(1)
    expect(useWizardStore.getState().boundaryConditions[0]).toMatchObject({
      name: 'Parete test',
      patchName: 'walls',
      type: 'wall',
    })
    expect(screen.queryByText('Modifica Boundary Condition')).toBeNull()
    expect(container.textContent).toContain('Parete test')
  })

  it('non salva una BC senza nome o patch', () => {
    render(<BoundaryConditionsPage />)

    fireEvent.click(screen.getByText('Pressure Outlet'))
    const dialog = document.querySelector('.fixed.inset-0') as HTMLElement
    const save = screen.getByText('Salva').closest('button') as HTMLButtonElement
    expect(save.disabled).toBe(true)

    fireEvent.change(dialog.querySelector('input')!, { target: { value: 'Uscita' } })
    expect(save.disabled).toBe(true)
  })

  it('applica il preset Internal Flow e aggiorna la tabella', () => {
    const { container } = render(<BoundaryConditionsPage />)

    fireEvent.click(screen.getByText('Internal Flow'))

    const conditions = useWizardStore.getState().boundaryConditions
    expect(conditions.map((c) => c.patchName)).toEqual(['inlet', 'outlet', 'walls'])
    expect(container.textContent).toContain('Outlet')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('rimuove una condizione dalla tabella', () => {
    useWizardStore.getState().setBoundaryConditions([bc(), bc({ id: 'bc2', name: 'Inlet', patchName: 'inlet' })])
    const { container } = render(<BoundaryConditionsPage />)

    const trash = container.querySelector('tbody svg.lucide-trash-2')!.closest('button') as HTMLButtonElement
    fireEvent.click(trash)

    expect(useWizardStore.getState().boundaryConditions).toHaveLength(1)
  })

  it('apre il dialog vuoto dal pulsante Aggiungi BC', () => {
    render(<BoundaryConditionsPage />)

    fireEvent.click(screen.getByText('Aggiungi BC'))
    expect(screen.getByText('Nuova Boundary Condition')).toBeTruthy()
  })

  it('modifica una condizione esistente senza duplicarla', () => {
    useWizardStore.getState().setBoundaryConditions([bc()])
    const { container } = render(<BoundaryConditionsPage />)

    // primo bottone di riga: matita (modifica)
    const edit = container.querySelectorAll('tbody button')[0] as HTMLButtonElement
    fireEvent.click(edit)
    expect(screen.getByText('Modifica Boundary Condition')).toBeTruthy()

    const dialog = document.querySelector('.fixed.inset-0') as HTMLElement
    fireEvent.change(dialog.querySelector('input')!, { target: { value: 'Pareti nuove' } })
    fireEvent.click(screen.getByText('Salva'))

    const conditions = useWizardStore.getState().boundaryConditions
    expect(conditions).toHaveLength(1)
    expect(conditions[0].name).toBe('Pareti nuove')
  })
})

describe('BCPresets', () => {
  afterEach(cleanup)

  it('applica il preset quando tutte le patch esistono', () => {
    const onApply = vi.fn()
    render(<BCPresets onApply={onApply} />)

    fireEvent.click(screen.getByText('Internal Flow'))
    expect(onApply).toHaveBeenCalledTimes(1)
    expect(onApply.mock.calls[0][0].map((c: BoundaryCondition) => c.patchName)).toEqual([
      'inlet',
      'outlet',
      'walls',
    ])
  })

  it('disabilita i preset con patch mancanti e spiega quali', () => {
    const { container } = render(<BCPresets onApply={vi.fn()} />)

    const button = screen.getByText('External Aerodynamics').closest('button') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.title).toContain('farfield')
    expect(container.textContent).toContain('Non applicabile: mancano farfield')
  })
})

describe('BCEditDialog', () => {
  beforeEach(() => useWizardStore.getState().reset())
  afterEach(cleanup)

  function renderDialog(overrides: Partial<React.ComponentProps<typeof BCEditDialog>> = {}) {
    const onSave = vi.fn()
    const onOpenChange = vi.fn()
    const props = {
      open: true,
      onOpenChange,
      initial: null as BoundaryCondition | null,
      onSave,
      ...overrides,
    }
    render(<BCEditDialog {...props} />)
    // il Dialog ora usa un portal su document.body
    return { props, onSave, onOpenChange, container: document.body as HTMLElement }
  }

  it('salva nome, patch e velocità di un velocity inlet', () => {
    const { props, onSave, container } = renderDialog()

    expect(screen.getByText('Nuova Boundary Condition')).toBeTruthy()
    fireEvent.change(container.querySelector('input')!, { target: { value: 'Ingresso' } })
    fireEvent.change(screen.getByPlaceholderText('es. inlet'), { target: { value: 'inlet' } })

    const velocityInputs = container.querySelectorAll<HTMLInputElement>('input[type="number"]')
    fireEvent.change(velocityInputs[0], { target: { value: '20' } })

    fireEvent.click(screen.getByText('Salva'))
    expect(onSave).toHaveBeenCalledTimes(1)
    const saved = onSave.mock.calls[0][0] as BoundaryCondition
    expect(saved).toMatchObject({ name: 'Ingresso', patchName: 'inlet', type: 'velocityInlet' })
    expect(saved.parameters.velocity).toEqual([20, 0, 0])
    expect(props.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('mostra la pressione cinematica per casi incomprimibili', () => {
    const { container } = renderDialog({ initial: bc({ type: 'pressureOutlet' }) })

    expect(screen.getByText(/Pressione cinematica/)).toBeTruthy()
    expect(container.textContent).toContain('pressione cinematica p/ρ')
  })

  it('per i casi comprimibili somma la pressione atmosferica', () => {
    useWizardStore.getState().setPhysicsConfig({ compressibility: 'compressible' })
    renderDialog({ initial: bc({ type: 'pressureInlet', parameters: { pressure: 100 } }) })

    expect(screen.getByText('Pressione relativa [Pa] (0 = 1 atm)')).toBeTruthy()
    expect(screen.getByText(/100 \+ 101325 = 101425 Pa/)).toBeTruthy()
  })

  it('avvisa su Empty fuori da un caso 2D e sul tipo wedge', () => {
    renderDialog({ initial: bc({ type: 'empty', patchName: 'inlet' }) })
    expect(screen.getByText(/Empty serve solo sulle facce di un caso 2D/)).toBeTruthy()

    cleanup()
    renderDialog({ initial: bc({ type: 'wedge', patchName: 'walls' }) })
    expect(screen.getByText(/Wedge richiede la mesh assialsimmetrica/)).toBeTruthy()
  })

  it('mostra la temperatura solo quando non è adiabatica', () => {
    const { container } = renderDialog({ initial: bc() })

    const selects = container.querySelectorAll('select')
    const temperature = selects[selects.length - 1]
    fireEvent.change(temperature, { target: { value: 'fixedValue' } })

    expect(container.textContent).toContain('K ≈')
    const temps = container.querySelectorAll<HTMLInputElement>('input[type="number"]')
    fireEvent.change(temps[temps.length - 1], { target: { value: '350' } })
    expect(container.textContent).toContain('K ≈ 76.9')
  })

  it('usa le patch disponibili nel menu e chiude con Annulla', () => {
    const { props, container } = renderDialog({ availablePatches: ['inlet', 'outlet', 'walls'] })

    const patchSelect = container.querySelector('select') as HTMLSelectElement
    const options = Array.from(patchSelect.options).map((o) => o.value)
    expect(options).toEqual(['', 'inlet', 'outlet', 'walls'])

    fireEvent.click(screen.getByText('Annulla'))
    expect(props.onOpenChange).toHaveBeenCalledWith(false)
  })

  it('il titolo diventa Modifica con una BC esistente', () => {
    renderDialog({ initial: bc({ name: 'Pareti' }) })
    expect(screen.getByText('Modifica Boundary Condition')).toBeTruthy()
  })
})

describe('BoundaryConditionsPage patch nel viewport', () => {
  beforeEach(() => {
    useWizardStore.getState().reset()
    useViewportStore.getState().setHoveredPatch(null)
  })
  afterEach(cleanup)

  it('evidenzia la patch al passaggio del mouse e apre la BC precompilata al clic', () => {
    const { container } = render(<BoundaryConditionsPage />)
    const chip = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('inlet') && b.textContent?.includes('Non impostata'),
    ) as HTMLButtonElement
    expect(chip).toBeTruthy()

    fireEvent.mouseEnter(chip)
    expect(useViewportStore.getState().hoveredPatch).toBe('inlet')
    fireEvent.mouseLeave(chip)
    expect(useViewportStore.getState().hoveredPatch).toBeNull()

    fireEvent.click(chip)
    expect(screen.getByText('Modifica Boundary Condition')).toBeTruthy()
    const dialog = document.querySelector('.fixed.inset-0') as HTMLElement
    expect(dialog.textContent).toContain('inlet')
  })

  it('al passaggio del mouse su una BC in tabella evidenzia la sua patch', () => {
    useWizardStore.getState().setBoundaryConditions([
      bc({ id: 'b1', name: 'Entrata', patchName: 'inlet', type: 'velocityInlet' }),
    ])
    render(<BoundaryConditionsPage />)
    const row = screen.getByText('Entrata').closest('tr') as HTMLTableRowElement
    fireEvent.mouseEnter(row)
    expect(useViewportStore.getState().hoveredPatch).toBe('inlet')
    fireEvent.mouseLeave(row)
    expect(useViewportStore.getState().hoveredPatch).toBeNull()
  })

  it('clic su una patch già configurata apre la BC esistente', () => {
    useWizardStore.getState().setBoundaryConditions([
      bc({ id: 'b1', name: 'Entrata', patchName: 'inlet', type: 'velocityInlet' }),
    ])
    const { container } = render(<BoundaryConditionsPage />)
    const chip = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('inlet') && b.textContent?.includes('velocityInlet'),
    ) as HTMLButtonElement
    fireEvent.click(chip)
    expect(screen.getByText('Modifica Boundary Condition')).toBeTruthy()
  })
})
