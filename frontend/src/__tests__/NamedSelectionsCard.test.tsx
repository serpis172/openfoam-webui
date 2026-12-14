// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { NamedSelectionsCard } from '@/features/geometry/NamedSelectionsCard'
import { useViewportStore } from '@/stores/viewportStore'
import { useWizardStore } from '@/stores/wizardStore'

const forces = {
  type: 'forces',
  name: 'forces',
  patches: ['wing'],
  fields: [],
  rho: 1.225,
  origin: [0, 0, 0],
} as never

describe('NamedSelectionsCard', () => {
  beforeEach(() => {
    useViewportStore.setState({ selections: [], pickMode: false })
    useWizardStore.setState({ functionObjects: [] })
  })

  afterEach(cleanup)

  it('parte vuota e spiega come creare una selezione', () => {
    render(<NamedSelectionsCard />)

    expect(screen.getByText(/Nessuna selezione/)).toBeTruthy()
    expect(screen.getByText('Usa come sonde')).toHaveProperty('disabled', true)
    expect(screen.getByText('Svuota')).toHaveProperty('disabled', true)
  })

  it('rinomina e cancella una selezione', () => {
    useViewportStore.getState().addSelection([1, 2, 3])
    render(<NamedSelectionsCard />)

    const input = screen.getByLabelText('Nome della selezione') as HTMLInputElement
    expect(input.value).toBe('selection_1')
    expect(screen.getByText('(1.0000, 2.0000, 3.0000)')).toBeTruthy()

    fireEvent.change(input, { target: { value: 'bordo d attacco' } })
    expect(useViewportStore.getState().selections[0].name).toBe('bordo d attacco')

    fireEvent.click(screen.getByTitle('Rimuovi'))
    expect(useViewportStore.getState().selections).toHaveLength(0)
    expect(screen.getByText(/Nessuna selezione/)).toBeTruthy()
  })

  it('attiva la modalita selezione e svuota il elenco', () => {
    useViewportStore.getState().addSelection([0, 0, 0])
    render(<NamedSelectionsCard />)

    fireEvent.click(screen.getByText('Seleziona nel viewport'))
    expect(useViewportStore.getState().pickMode).toBe(true)
    expect(screen.getByText('Selezione attiva')).toBeTruthy()

    fireEvent.click(screen.getByText('Svuota'))
    expect(useViewportStore.getState().selections).toHaveLength(0)
  })

  it('manda le selezioni alle sonde senza toccare le altre funzioni', () => {
    const stops = useViewportStore.getState()
    stops.addSelection([1, 1, 1])
    stops.addSelection([2, 2, 2], 'seconda')
    useWizardStore.setState({
      functionObjects: [forces, { ...(forces as object), name: 'probes_selections' } as never],
    })

    render(<NamedSelectionsCard />)
    fireEvent.click(screen.getByText('Usa come sonde'))

    const created = useWizardStore.getState().functionObjects
    expect(created).toHaveLength(2)
    expect(created[0].name).toBe('forces')
    const probes = created.find((fo) => fo.name === 'probes_selections')
    expect(probes).toMatchObject({
      type: 'probes',
      fields: ['U', 'p'],
      rho: 1.225,
      probe_locations: [
        [1, 1, 1],
        [2, 2, 2],
      ],
    })
    expect(screen.getByText(/una sonda per ogni/)).toBeTruthy()
  })
})
