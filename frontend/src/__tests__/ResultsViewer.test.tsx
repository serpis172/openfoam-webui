// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/api/results', () => ({ resultsApi: { times: vi.fn(), fields: vi.fn() } }))
vi.mock('@/api/runs', () => ({ runsApi: { residuals: vi.fn(), downloadReport: vi.fn() } }))
vi.mock('@/api/files', () => ({ filesApi: { downloadAll: vi.fn() } }))

import { resultsApi } from '@/api/results'
import { runsApi } from '@/api/runs'
import { filesApi } from '@/api/files'
import { ResultsControls } from '@/features/results/ResultsControls'
import { ResultsExport } from '@/features/results/ResultsExport'
import { ToastProvider } from '@/hooks/useToast'
import { useResultsStore } from '@/stores/resultsStore'
import { useViewportStore } from '@/stores/viewportStore'

const times = vi.mocked(resultsApi.times)
const fields = vi.mocked(resultsApi.fields)
const residuals = vi.mocked(runsApi.residuals)
const downloadReport = vi.mocked(runsApi.downloadReport)
const downloadAll = vi.mocked(filesApi.downloadAll)

function renderControls() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ResultsControls caseId="c1" />
    </QueryClientProvider>,
  )
}

describe('ResultsControls', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useResultsStore.getState().reset()
    times.mockResolvedValue({
      times: [
        { index: 0, time: 0, file: '0/p' },
        { index: 1, time: 10, file: '10/p' },
      ],
    })
    fields.mockResolvedValue({
      time: { index: 1, time: 10, file: '10/p' },
      bounds: [0, 0, 0, 1, 1, 1],
      n_cells: 100,
      fields: [
        { name: 'p', type: 'scalar', min: 0, max: 1 },
        { name: 'U', type: 'vector', min: 0, max: 2 },
      ],
    })
  })
  afterEach(cleanup)

  it('spiega quando non ci sono risultati', async () => {
    times.mockRejectedValue(new Error('404'))
    renderControls()

    expect(await screen.findByText(/Nessun risultato disponibile/)).toBeTruthy()
  })

  it('spiega quando l\'elenco dei tempi è vuoto', async () => {
    times.mockResolvedValue({ times: [] })
    renderControls()

    expect(await screen.findByText(/Nessun risultato disponibile/)).toBeTruthy()
  })

  it('cambia tempo, campo e colormap', async () => {
    const { container } = renderControls()
    await screen.findByText('Campo e tempo')
    await screen.findByText(/Tempo:/)

    const selects = container.querySelectorAll('select')
    await waitFor(() => expect((selects[0] as HTMLSelectElement).options.length).toBe(2))
    fireEvent.change(selects[0], { target: { value: 'U' } })
    expect(useResultsStore.getState().field).toBe('U')
    expect(useResultsStore.getState().iso.field).toBe('U')

    const colormap = (selects[1] as HTMLSelectElement).options[1].value
    fireEvent.change(selects[1], { target: { value: colormap } })
    expect(useResultsStore.getState().colormap).toBe(colormap)

    const timeSlider = container.querySelectorAll<HTMLInputElement>('input[type="range"]')[0]
    fireEvent.change(timeSlider, { target: { value: '0' } })
    expect(useResultsStore.getState().timeIndex).toBe(0)
  })

  it('gestisce il range manuale', async () => {
    const { container } = renderControls()
    await screen.findByText('Campo e tempo')

    fireEvent.click(screen.getByLabelText('Range manuale'))
    expect(useResultsStore.getState().rangeMode).toBe('manual')

    fireEvent.change(screen.getByLabelText('minimo'), { target: { value: '-1' } })
    fireEvent.change(screen.getByLabelText('massimo'), { target: { value: '5' } })
    expect(useResultsStore.getState().min).toBe(-1)
    expect(useResultsStore.getState().max).toBe(5)
    expect(container.textContent).toContain('Range manuale')
  })

  it('accende e spegne superfici, tagli, clip, linee e isosuperfici', async () => {
    const { container } = renderControls()
    await screen.findByText('Campo e tempo')

    fireEvent.click(screen.getByLabelText('Superficie del dominio (contorni)'))
    expect(useResultsStore.getState().surface.enabled).toBe(false)
    fireEvent.click(screen.getByLabelText('Superficie del dominio (contorni)'))
    expect(useResultsStore.getState().surface.opacity).toBe(0.7)
    const opacity = screen.getByText(/Opacità/).querySelector('input') as HTMLInputElement
    fireEvent.change(opacity, { target: { value: '0.5' } })
    expect(useResultsStore.getState().surface.opacity).toBe(0.5)

    fireEvent.click(screen.getByLabelText('Piano di taglio'))
    expect(useResultsStore.getState().slice.enabled).toBe(false)
    fireEvent.click(screen.getByLabelText('Piano di taglio'))
    fireEvent.change(screen.getByLabelText('Posizione del piano'), { target: { value: '0.2' } })
    expect(useResultsStore.getState().slice.position).toBe(0.2)

    fireEvent.click(screen.getByLabelText('Clip (sezione del volume)'))
    expect(useResultsStore.getState().clip.enabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Posizione del clip'), { target: { value: '0.7' } })
    expect(useResultsStore.getState().clip.position).toBe(0.7)
    fireEvent.click(screen.getByLabelText('Inverti lato'))
    expect(useResultsStore.getState().clip.invert).toBe(true)

    const axisGroups = screen.getAllByRole('group')
    fireEvent.click(axisGroups[0].querySelectorAll('button')[2])
    expect(useResultsStore.getState().slice.normal).toBe('z')

    expect(useResultsStore.getState().streamlines.enabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Linee di flusso (streamlines)'))
    expect(useResultsStore.getState().streamlines.enabled).toBe(false)
    fireEvent.click(screen.getByLabelText('Linee di flusso (streamlines)'))
    const seeds = screen.getByText(/Semi:/).querySelector('input') as HTMLInputElement
    fireEvent.change(seeds, { target: { value: '12' } })
    expect(useResultsStore.getState().streamlines.seeds).toBe(12)

    fireEvent.click(screen.getByLabelText('Isosuperficie'))
    const iso = screen.getByText(/Valore di p:/).querySelector('input') as HTMLInputElement
    fireEvent.change(iso, { target: { value: '0.4' } })
    expect(useResultsStore.getState().iso.value).toBe(0.4)

    expect(container.textContent).toContain('Livelli')
  })
})

describe('ResultsExport', () => {
  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

  beforeEach(() => {
    vi.clearAllMocks()
    residuals.mockResolvedValue({ case_id: 'c1', residuals: { Ux: [1, 0.5], p: [2] } })
    downloadAll.mockResolvedValue(undefined)
    downloadReport.mockResolvedValue(undefined)
    useViewportStore.setState({ capture: null })
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:test'),
      revokeObjectURL: vi.fn(),
    })
  })

  afterEach(cleanup)

  function renderExport() {
    return render(
      <ToastProvider>
        <ResultsExport projectId="c1" />
      </ToastProvider>,
    )
  }

  it('avvisa quando lo screenshot non è disponibile', () => {
    renderExport()

    fireEvent.click(screen.getByText('Screenshot PNG'))
    expect(screen.getByText('Screenshot non disponibile')).toBeTruthy()
  })

  it('scarica lo screenshot quando il viewport lo espone', () => {
    useViewportStore.setState({ capture: () => 'data:image/png;base64,aaaa' })
    renderExport()

    fireEvent.click(screen.getByText('Screenshot PNG'))
    expect(clickSpy).toHaveBeenCalled()
    expect(useViewportStore.getState().capture).toBeTypeOf('function')
  })

  it('esporta i residui in CSV', async () => {
    renderExport()

    fireEvent.click(screen.getByText('Residui (CSV)'))

    await waitFor(() => expect(residuals).toHaveBeenCalledWith('c1'))
    await waitFor(() => expect(clickSpy).toHaveBeenCalled())
    expect(URL.createObjectURL).toHaveBeenCalled()
  })

  it('spiega quando non ci sono residui da esportare', async () => {
    residuals.mockResolvedValue({ case_id: 'c1', residuals: {} })
    renderExport()

    fireEvent.click(screen.getByText('Residui (CSV)'))
    expect(await screen.findByText('Esportazione fallita')).toBeTruthy()
    expect(screen.getByText('Nessun residuo da esportare')).toBeTruthy()
  })

  it('scarica lo ZIP del caso', async () => {
    renderExport()

    fireEvent.click(screen.getByText('Scarica tutto (ZIP)'))
    await waitFor(() => expect(downloadAll).toHaveBeenCalledWith('c1'))
  })

  it('scarica il report PDF del caso', async () => {
    renderExport()

    fireEvent.click(screen.getByText('Report PDF (mesh, BC, Cd/Cl)'))
    await waitFor(() => expect(downloadReport).toHaveBeenCalledWith('c1'))
  })
})
