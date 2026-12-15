// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NamedSelectionsCard } from '@/features/geometry/NamedSelectionsCard'
import { useViewportStore } from '@/stores/viewportStore'
import { useWizardStore, defaultMeshSettings } from '@/stores/wizardStore'

describe('Regione di raffinamento da selezione 3D', () => {
  beforeEach(() => {
    useViewportStore.setState({ selections: [], pickMode: false })
    useWizardStore.setState({
      meshSettings: { ...defaultMeshSettings, refinementBoxes: [] },
      functionObjects: [],
    })
  })
  afterEach(cleanup)

  it('crea un box attorno a due selezioni con margine', () => {
    useViewportStore.setState({
      selections: [
        { id: 's1', name: 'wake start', point: [1, 0, 0], createdAt: 1 },
        { id: 's2', name: 'wake end', point: [2, 1, 0], createdAt: 2 },
      ],
    })
    render(<NamedSelectionsCard />)

    fireEvent.click(screen.getByText('Regione di raffinamento'))

    const boxes = useWizardStore.getState().meshSettings.refinementBoxes
    expect(boxes).toHaveLength(1)
    expect(boxes[0].name).toBe('region_1')
    expect(boxes[0].min[0]).toBeCloseTo(0.9)
    expect(boxes[0].max[0]).toBeCloseTo(2.1)
    expect(boxes[0].min[1]).toBeCloseTo(-0.1)
    expect(boxes[0].max[1]).toBeCloseTo(1.1)
    expect(boxes[0].level).toBe(defaultMeshSettings.surfaceRefinement)
  })

  it('usa il nome della selezione per un solo punto e non duplica i nomi', () => {
    useViewportStore.setState({
      selections: [{ id: 's1', name: 'ala destra', point: [0, 0, 0], createdAt: 1 }],
    })
    render(<NamedSelectionsCard />)

    fireEvent.click(screen.getByText('Regione di raffinamento'))
    fireEvent.click(screen.getByText('Regione di raffinamento'))

    const boxes = useWizardStore.getState().meshSettings.refinementBoxes
    expect(boxes.map((b) => b.name)).toEqual(['ala_destra', 'ala_destra_2'])
    expect(boxes[0].min[0]).toBeCloseTo(-0.05)
    expect(boxes[0].max[0]).toBeCloseTo(0.05)
  })

  it('il pulsante e\u2019 disattivo senza selezioni', () => {
    render(<NamedSelectionsCard />)
    const button = screen.getByText('Regione di raffinamento').closest('button') as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })
})
