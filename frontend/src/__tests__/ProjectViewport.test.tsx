// @vitest-environment jsdom
import React from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const h = vi.hoisted(() => ({
  stl: null as any,
  glb: null as any,
  three: {
    camera: { position: { copy: vi.fn(), set: vi.fn(), length: () => 1 }, up: { set: vi.fn() }, lookAt: vi.fn(), updateProjectionMatrix: vi.fn() },
    controls: { target: { copy: vi.fn() }, update: vi.fn() },
    gl: { render: vi.fn(), domElement: { toDataURL: () => 'data:image/png;base64,xxx' } },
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
vi.mock('@/components/viewport/STLModel', () => ({
  STLModel: (props: any) => {
    h.stl = props
    return React.createElement('div', null, 'modello stl')
  },
}))
vi.mock('@/components/viewport/GLTFModel', () => ({
  GLTFModel: (props: any) => {
    h.glb = props
    return React.createElement('div', null, 'modello glb')
  },
}))
vi.mock('@/components/viewport/ResultsScene', () => ({
  ResultsScene: () => React.createElement('div', null, 'scena risultati'),
}))
vi.mock('@/api/mesh', () => ({
  meshApi: { report: vi.fn(), previewUrl: vi.fn(() => '/api/files/c1/download/mesh_preview.glb') },
}))
vi.mock('@/api/files', () => ({
  filesApi: {
    downloadUrl: vi.fn(() => '/api/files/c1/download/wing.stl'),
    list: vi.fn(),
    listFolder: vi.fn(),
  },
}))

import { meshApi } from '@/api/mesh'
import { filesApi } from '@/api/files'
import { ProjectViewport } from '@/components/viewport/ProjectViewport'
import { useWizardStore } from '@/stores/wizardStore'
import { useViewportStore } from '@/stores/viewportStore'

const report = vi.mocked(meshApi.report)
const downloadUrl = vi.mocked(filesApi.downloadUrl)
const listFiles = vi.mocked(filesApi.listFolder)

function renderViewport(section = 'geometry') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/projects/c1/${section}`]}>
        <Routes>
          <Route path="/projects/:projectId/:section" element={<ProjectViewport projectId="c1" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('ProjectViewport', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.stl = null
    h.glb = null
    useWizardStore.getState().reset()
    useViewportStore.setState({
      wireframe: false,
      showDomain: true,
      pickMode: false,
      resetTick: 0,
      selections: [],
      capture: null,
      geometryStats: null,
      geometryValidation: null,
    })
    report.mockResolvedValue({ status: 'not_generated', hasPreview: false, issues: [] })
    listFiles.mockResolvedValue([{ path: 'constant/triSurface/wing.stl', size: 100 }])
  })
  afterEach(cleanup)

  it('invita a caricare una geometria', () => {
    renderViewport()

    expect(screen.getByText('Nessuna geometria')).toBeTruthy()
    expect(screen.queryByTestId('canvas')).toBeNull()
  })

  it('mostra il modello STL e i suoi comandi', async () => {
    useWizardStore.getState().setGeometryFileName('wing.stl')
    const { container } = renderViewport()

    expect(await screen.findByText('modello stl')).toBeTruthy()
    expect(downloadUrl).toHaveBeenCalledWith('c1', 'constant/triSurface/wing.stl')
    expect(h.stl.source).toBe('/api/files/c1/download/wing.stl')
    expect(container.querySelector('[class*="viewport-bg"]')).toBeTruthy()

    fireEvent.click(screen.getByTitle('Wireframe'))
    expect(useViewportStore.getState().wireframe).toBe(true)

    fireEvent.click(screen.getByTitle('Mostra dominio e punto di seed'))
    expect(useViewportStore.getState().showDomain).toBe(false)

    fireEvent.click(screen.getByTitle('Seleziona regione (crea box di raffinamento)'))
    expect(useViewportStore.getState().pickMode).toBe(true)

    fireEvent.click(screen.getByTitle('Reset vista'))
    expect(useViewportStore.getState().resetTick).toBe(1)
  })

  it('una selezione nel viewport diventa nome e box di raffinamento', async () => {
    useWizardStore.getState().setGeometryFileName('wing.stl')
    renderViewport()
    await screen.findByText('modello stl')

    fireEvent.click(screen.getByTitle('Seleziona regione (crea box di raffinamento)'))
    act(() => h.stl.onPick([1, 2, 3]))

    expect(useViewportStore.getState().selections).toHaveLength(1)
    expect(useViewportStore.getState().selections[0].point).toEqual([1, 2, 3])
    expect(useWizardStore.getState().meshSettings.refinementBoxes[0]).toMatchObject({
      name: 'region_1',
      min: [0.5, 1.5, 2.5],
      max: [1.5, 2.5, 3.5],
      level: 2,
    })
  })

  it('salva statistiche e validazione della geometria', async () => {
    useWizardStore.getState().setGeometryFileName('wing.stl')
    renderViewport()
    await screen.findByText('modello stl')

    const stats = { vertices: 1, faces: 2, edges: 3, boundingBox: { min: [0, 0, 0], max: [1, 1, 1] } }
    act(() => h.stl.onStats(stats))
    expect(useViewportStore.getState().geometryStats).toEqual(stats)

    const validation = { valid: true, errors: [], warnings: [], suggestions: [] }
    act(() => h.stl.onValidation(validation))
    expect(useViewportStore.getState().geometryValidation).toEqual(validation)
  })

  it('se lo STL non e\' più nel caso mostra lo stato vuoto senza chiedere il file', async () => {
    listFiles.mockResolvedValue([])
    useWizardStore.getState().setGeometryFileName('wing.stl')
    renderViewport()

    expect(await screen.findByText('Nessuna geometria')).toBeTruthy()
    expect(screen.queryByText('modello stl')).toBeNull()
    expect(downloadUrl).not.toHaveBeenCalled()
  })

  it('mostra la preview della mesh quando c\'è', async () => {
    report.mockResolvedValue({ status: 'ready', hasPreview: true, generatedAt: '2026-01-01', issues: [] })
    renderViewport('mesh')

    expect(await screen.findByText('modello glb')).toBeTruthy()
    expect(meshApi.previewUrl).toHaveBeenCalledWith('c1', '2026-01-01')
    expect(h.glb).toMatchObject({ wireframe: true, color: '#ccffdd' })
  })

  it('nella sezione risultati lascia disegnare la scena dei risultati', () => {
    renderViewport('results')

    expect(screen.getByText('scena risultati')).toBeTruthy()
    expect(screen.queryByTitle('Mostra dominio e punto di seed')).toBeNull()
    expect(screen.getByTitle('Wireframe superficie')).toBeTruthy()
  })

  it('scarica lo screenshot solo se il viewport lo espone', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    useWizardStore.getState().setGeometryFileName('wing.stl')
    renderViewport()
    await screen.findByText('modello stl')

    // lo ScreenshotBinder dentro il Canvas finto registra la sua capture: qui la togliamo
    act(() => useViewportStore.setState({ capture: null }))
    fireEvent.click(screen.getByTitle('Screenshot PNG'))
    expect(clickSpy).not.toHaveBeenCalled()

    act(() => useViewportStore.setState({ capture: () => 'data:image/png;base64,xxx' }))
    fireEvent.click(screen.getByTitle('Screenshot PNG'))
    expect(clickSpy).toHaveBeenCalled()

    clickSpy.mockRestore()
  })

  it('pulisce le informazioni geometriche allo smontaggio', async () => {
    useWizardStore.getState().setGeometryFileName('wing.stl')
    useViewportStore.setState({
      geometryStats: { vertices: 1, faces: 2, edges: 3, boundingBox: { min: [0, 0, 0], max: [1, 1, 1] } },
    })
    const { unmount } = renderViewport()
    await screen.findByText('modello stl')

    unmount()
    expect(useViewportStore.getState().geometryStats).toBeNull()
  })

  it('aspetta il report della mesh senza rompere il viewport', async () => {
    renderViewport('mesh')

    await waitFor(() => expect(report).toHaveBeenCalledWith('c1'))
    expect(screen.getByText('Nessuna geometria')).toBeTruthy()
  })

  it('accetta la lista geometrie già in cache come array (stessa query di ProjectLayout)', async () => {
    // Regressione: ProjectLayout e ProjectViewport condividono la chiave
    // ['geometryFiles', id]. Con forme diverse in cache il viewport leggeva
    // `.files` da un array (undefined.some) e l'ErrorBoundary lo spegneva.
    useWizardStore.getState().setGeometryFileName('wing.stl')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(['geometryFiles', 'c1'], [{ path: 'constant/triSurface/wing.stl', size: 100 }])
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/projects/c1/geometry']}>
          <Routes>
            <Route path="/projects/:projectId/:section" element={<ProjectViewport projectId="c1" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    expect(await screen.findByText('modello stl')).toBeTruthy()
    expect(downloadUrl).toHaveBeenCalledWith('c1', 'constant/triSurface/wing.stl')
  })
})
