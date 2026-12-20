// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JobProgressCard } from '@/components/ui/JobProgressCard'
import { fallbackProgress, progressMessageKey } from '@/lib/jobProgress'

describe('JobProgressCard', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('mostra percentuale, messaggio, fase, tempo trascorso e stima rimasta', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-20T10:00:10Z'))
    render(
      <JobProgressCard
        title="Generazione mesh"
        kind="mesh"
        status="STARTED"
        step="snappyHexMesh"
        startedAt="2026-12-20T10:00:00Z"
        progress={50}
      />,
    )

    const bar = screen.getByRole('progressbar')
    expect(bar.getAttribute('aria-valuenow')).toBe('50')
    expect(screen.getByText('50%')).toBeTruthy()
    expect(screen.getByText("Ritagliamo la mesh attorno all'oggetto.")).toBeTruthy()
    expect(screen.getByText('Fase: snappyHexMesh')).toBeTruthy()
    expect(screen.getByText('Tempo trascorso: 10s')).toBeTruthy()
    expect(screen.getByText('Tempo rimasto (stima): ~10s')).toBeTruthy()
  })

  it('usa la stima locale quando il backend non fornisce progress', () => {
    render(
      <JobProgressCard
        title="Mesh"
        kind="mesh"
        status="STARTED"
        step="blockMesh"
      />,
    )

    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('5')
    expect(screen.getByText('Disegniamo la griglia di calcolo.')).toBeTruthy()
    expect(screen.queryByText(/Tempo trascorso:/)).toBeNull()
  })

  it('a 100% non mostra il tempo rimasto', () => {
    render(
      <JobProgressCard
        title="Simulazione"
        kind="run"
        status="completed"
        step="simpleFoam"
        startedAt="2026-12-20T10:00:00Z"
      />,
    )

    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100')
    expect(screen.queryByText(/Tempo rimasto/)).toBeNull()
  })
})

describe('stime locali di avanzamento', () => {
  it('copre stati, fasi mesh e fallback del solver', () => {
    expect(fallbackProgress('mesh', 'PENDING', 'blockMesh', 5)).toBe(0)
    expect(fallbackProgress('mesh', 'SUCCESS', null, 10)).toBe(100)
    expect(fallbackProgress('mesh', 'FAILED', null, 10)).toBe(0)
    expect(fallbackProgress('run', 'preparing', null, 10)).toBeGreaterThan(0)
    expect(fallbackProgress('mesh', 'STARTED', 'blockMesh', null)).toBe(5)
    expect(fallbackProgress('mesh', 'STARTED', 'sconosciuta', 10)).toBe(3)
    expect(fallbackProgress('mesh', 'postprocessing', null, 10)).toBe(97)
    expect(fallbackProgress('mesh', 'meshing', null, 10)).toBeGreaterThan(2)
    expect(fallbackProgress('run', 'STARTED', 'snappyHexMesh', 10)).toBeGreaterThan(3)
    expect(fallbackProgress('run', 'STARTED', 'setFields', 10)).toBe(14)
    expect(fallbackProgress('run', 'STARTED', 'reconstructPar', 10)).toBe(92)
    expect(fallbackProgress('run', 'STARTED', 'foamToVTK', 10)).toBe(14)
    expect(fallbackProgress('run', 'postprocessing', null, 10)).toBe(98)
    expect(fallbackProgress('run', 'meshing', null, 10)).toBe(10)
    expect(fallbackProgress('run', 'STARTED', null, 10)).toBeGreaterThan(15)
  })

  it('sceglie il messaggio per stato, fase o solver', () => {
    expect(progressMessageKey('mesh', 'PENDING')).toContain('In coda')
    expect(progressMessageKey('mesh', 'STARTED', 'blockMesh')).toBe('Disegniamo la griglia di calcolo.')
    expect(progressMessageKey('run', 'STARTED', 'simpleFoam')).toBe('Il solver {step} calcola il flusso.')
    expect(progressMessageKey('mesh', 'STARTED', null)).toBe('Lavoro in corso…')
    expect(progressMessageKey('run', 'preparing', null)).toBe('Prepariamo il caso per OpenFOAM.')
    expect(progressMessageKey('run', 'meshing', null)).toBe("Costruiamo la mesh attorno all'oggetto.")
    expect(progressMessageKey('run', 'postprocessing', null)).toBe('Raccogliamo risultati e immagini.')
    expect(progressMessageKey('run', 'STARTED', null)).toBe('Il solver calcola il flusso, iterazione dopo iterazione.')
  })
})
