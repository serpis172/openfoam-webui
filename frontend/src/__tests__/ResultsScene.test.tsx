// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const h = vi.hoisted(() => ({
  three: {
    camera: { position: { copy: vi.fn() }, up: { set: vi.fn() }, lookAt: vi.fn(), updateProjectionMatrix: vi.fn() },
    controls: { target: { copy: vi.fn() }, update: vi.fn() },
    gl: { render: vi.fn(), domElement: { toDataURL: () => 'data:image/png;base64,zzz' } },
    scene: {},
  },
}))

vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children }: any) => React.createElement('div', { 'data-testid': 'canvas' }, children),
  useThree: (selector?: any) => (selector ? selector(h.three) : h.three),
  useLoader: vi.fn(),
}))
vi.mock('@react-three/drei', () => ({
  OrbitControls: () => null,
  GizmoHelper: ({ children }: any) => React.createElement('div', null, children),
  GizmoViewport: () => null,
  useGizmoContext: () => ({ tweenCamera: vi.fn() }),
}))
vi.mock('@/components/viewport/AxisGizmo', () => ({ AxisGizmo: () => null }))
vi.mock('@/api/results', () => ({
  resultsApi: {
    times: vi.fn(),
    fields: vi.fn(),
    surface: vi.fn(),
    slice: vi.fn(),
    clip: vi.fn(),
    streamlines: vi.fn(),
    isosurface: vi.fn(),
  },
}))

import { resultsApi } from '@/api/results'
import { ResultsScene } from '@/components/viewport/ResultsScene'
import { useResultsStore } from '@/stores/resultsStore'
import { useViewportStore } from '@/stores/viewportStore'

const fields = vi.mocked(resultsApi.fields)
const surface = vi.mocked(resultsApi.surface)
const slice = vi.mocked(resultsApi.slice)
const clip = vi.mocked(resultsApi.clip)
const streamlines = vi.mocked(resultsApi.streamlines)
const isosurface = vi.mocked(resultsApi.isosurface)

const surfaceData = {
  kind: 'surface' as const,
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  indices: new Uint32Array([0, 1, 2]),
  fields: { p: { values: new Float32Array([0, 0.5, 1]), min: 0, max: 1 } },
}

const linesData = { ...surfaceData, kind: 'lines' as const }

const fieldsPayload = {
  time: { index: 1, time: 10, file: '10/p' },
  bounds: [0, 0, 0, 1, 1, 1],
  n_cells: 10,
  fields: [
    { name: 'p', type: 'scalar' as const, min: 0, max: 1 },
    { name: 'U', type: 'vector' as const, min: 0, max: 2 },
  ],
}

function renderScene() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ResultsScene caseId="c1" />
    </QueryClientProvider>,
  )
}

describe('ResultsScene', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useResultsStore.getState().reset()
    useViewportStore.setState({ wireframe: false, capture: null })
    fields.mockResolvedValue(fieldsPayload)
    surface.mockResolvedValue(surfaceData)
    slice.mockResolvedValue(surfaceData)
    clip.mockResolvedValue(surfaceData)
    streamlines.mockResolvedValue(linesData)
    isosurface.mockResolvedValue(surfaceData)
  })
  afterEach(cleanup)

  it('mostra l\'attesa durante la lettura', () => {
    fields.mockReturnValue(new Promise(() => {}))
    renderScene()

    expect(screen.getByText(/Lettura risultati/)).toBeTruthy()
  })

  it('spiega quando i risultati non ci sono', async () => {
    fields.mockRejectedValue(new Error('nessun campo esportato'))
    renderScene()

    expect(await screen.findByText('Nessun risultato da mostrare')).toBeTruthy()
    expect(screen.getByText('nessun campo esportato')).toBeTruthy()
  })

  it('disegna superficie e piano di taglio con la legenda del campo', async () => {
    const { container } = renderScene()

    // superficie, piano di taglio e piano d'ombra
    await waitFor(() => expect(container.querySelectorAll('mesh').length).toBe(3))
    // le linee di flusso sono attive di default
    await waitFor(() => expect(container.querySelectorAll('lineSegments').length).toBe(1))
    expect(container.querySelector('shadowmaterial')).toBeTruthy()
    expect(screen.getByTestId('canvas')).toBeTruthy()
    expect(container.textContent).toContain('0.00')
    expect(container.textContent).toContain('1.00')
    expect(surface).toHaveBeenCalledWith('c1', undefined)
    expect(slice).toHaveBeenCalledWith('c1', { normal: 'y', position: 0.5, time: undefined })
  })

  it('aggiunge clip, linee di flusso e isosuperficie quando richiesti', async () => {
    useResultsStore.getState().set({
      clip: { enabled: true, normal: 'x', position: 0.3, invert: true },
      streamlines: { enabled: true, seeds: 8 },
      iso: { enabled: true, field: 'p', value: 0.5 },
    })
    const { container } = renderScene()

    // superficie, piano di taglio, clip, isosuperficie e piano d'ombra
    await waitFor(() => expect(container.querySelectorAll('mesh').length).toBe(5))
    expect(container.querySelectorAll('lineSegments').length).toBe(1)
    expect(clip).toHaveBeenCalledWith('c1', { normal: 'x', position: 0.3, invert: true, time: undefined })
    expect(streamlines).toHaveBeenCalledWith('c1', { seeds: 8, time: undefined })
    expect(isosurface).toHaveBeenCalledWith('c1', { field: 'p', value: 0.5, time: undefined })
  })

  it('ricarica i campi quando cambia il passo temporale', async () => {
    fields.mockImplementation(async (_caseId: string, time?: number) =>
      time === 2
        ? { ...fieldsPayload, fields: [{ name: 'p', type: 'scalar' as const, min: -2, max: 4 }] }
        : fieldsPayload,
    )
    const { container } = renderScene()

    await waitFor(() => expect(fields).toHaveBeenCalledWith('c1', undefined))
    await waitFor(() => expect(container.textContent).toContain('0.00'))

    useResultsStore.getState().set({ timeIndex: 2 })

    await waitFor(() => expect(fields).toHaveBeenLastCalledWith('c1', 2))
    await waitFor(() => expect(container.textContent).toContain('-2.0'))
    expect(container.textContent).toContain('4.00')
  })

  it('mostra gli errori dei singoli livelli', async () => {
    slice.mockRejectedValue(new Error('server occupato'))
    const { container } = renderScene()

    await waitFor(() => expect(container.textContent).toContain('Piano di taglio: server occupato'))
  })
})
