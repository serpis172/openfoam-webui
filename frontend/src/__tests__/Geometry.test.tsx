// @vitest-environment jsdom
import React from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/api/geometry', () => ({ geometryApi: { analyze: vi.fn(), scale: vi.fn(), transform: vi.fn() } }))
vi.mock('@/api/files', () => ({ filesApi: { uploadGeometry: vi.fn() } }))

import { geometryApi } from '@/api/geometry'
import { filesApi } from '@/api/files'
import { GeometryPage } from '@/features/geometry/GeometryPage'
import { GeometryUpload } from '@/features/geometry/GeometryUpload'
import { GeometryAnalysis } from '@/features/geometry/GeometryAnalysis'
import { GeometryStats } from '@/features/geometry/GeometryStats'
import { GeometryValidation } from '@/features/geometry/GeometryValidation'
import { GeometryScaleCard } from '@/features/geometry/GeometryScaleCard'
import { GeometryTransformCard } from '@/features/geometry/GeometryTransformCard'
import { ToastProvider } from '@/hooks/useToast'
import { useWizardStore } from '@/stores/wizardStore'
import { useViewportStore } from '@/stores/viewportStore'

const analyze = vi.mocked(geometryApi.analyze)
const scaleGeometry = vi.mocked(geometryApi.scale)
const transformGeometry = vi.mocked(geometryApi.transform)
const uploadGeometry = vi.mocked(filesApi.uploadGeometry)

const analysis = {
  file: 'wing.stl',
  repair: { requested: false, applied: false, actions: [], watertight_before: true, watertight_after: true },
  metrics: {
    vertices: 8,
    faces: 12,
    bounding_box: { min: [0, 0, 0], max: [1, 1, 1] },
    extents: [1, 1, 1],
    characteristic_length: 1,
    frontal_area: 0.5,
    surface_area: 6,
    volume: 1,
    watertight: true,
  },
  flow: {
    velocity: 10,
    nu: 1.5e-5,
    reynolds: 666667,
    regime: 'turbulent' as const,
    turbulence_model: 'kOmegaSST',
    laminar: false,
    reasons: ['Re alto: regime turbolento'],
    first_cell_height_yplus1: 0.0001,
    first_cell_height_yplus30: 0.002,
    suggested_first_layer_thickness: 0.0005,
  },
  suggested: {
    domain_min: [-2, -2, -2] as [number, number, number],
    domain_max: [4, 4, 4] as [number, number, number],
    location_in_mesh: [-2, -2, 2] as [number, number, number],
    base_cell_size: 0.1,
    cells: [60, 60, 60] as [number, number, number],
    surface_refinement: 4,
    blockage_ratio: 0.02,
  },
  warnings: ['La geometria non è chiusa'],
}

const stats = {
  vertices: 1234,
  faces: 2468,
  edges: 3702,
  surfaceArea: 3.14159,
  boundingBox: { min: [-1, -1, -1] as [number, number, number], max: [1, 1, 1] as [number, number, number] },
}

const validation = {
  valid: false,
  errors: ['buco sulla superficie'],
  warnings: ['normali incoerenti'],
  suggestions: ['usa Ripara'],
}

function withProviders(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/projects/c1']}>
        <ToastProvider>
          <Routes>
            <Route path="/projects/:projectId" element={ui} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('GeometryPage', () => {
  beforeEach(() => {
    useWizardStore.getState().reset()
    useViewportStore.setState({ geometryStats: null, geometryValidation: null })
  })
  afterEach(cleanup)

  it('mostra upload, analisi e stati vuoti', () => {
    const { container } = render(withProviders(<GeometryPage />))

    expect(screen.getByText('Geometria')).toBeTruthy()
    expect(container.textContent).toContain('In attesa di una geometria')
    expect(container.textContent).toContain('Carica un file STL per analizzarlo.')
    expect(container.textContent).toContain('Formati supportati: STL, OBJ, VTK, VTP')
    expect(container.textContent).not.toContain('STEP')
    expect(container.querySelector('input[type="file"]')?.getAttribute('accept') ?? '').not.toContain('step')
  })

  it('mostra statistiche e validazione quando arrivano dal viewport', () => {
    useViewportStore.getState().setGeometryInfo(stats, validation)
    const { container } = render(withProviders(<GeometryPage />))

    expect(container.textContent).toContain('1,234')
    expect(container.textContent).toContain('3.142 m²')
    expect(container.textContent).toContain('buco sulla superficie')
    expect(container.textContent).toContain('normali incoerenti')
    expect(container.textContent).toContain('usa Ripara')
  })
})

describe('GeometryScaleCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWizardStore.getState().reset()
    useViewportStore.setState({ geometryStats: stats, geometryRevision: 0 })
  })
  afterEach(cleanup)

  it('chiede un file STL quando la geometria non è caricata', () => {
    render(withProviders(<GeometryScaleCard projectId="c1" />))
    expect(screen.getByText('Scala geometria')).toBeTruthy()
    expect(screen.getByText('Carica un file STL per cambiarne la scala.')).toBeTruthy()
  })

  it('applica un preset, mostra la nuova dimensione e aggiorna il viewport', async () => {
    useWizardStore.getState().setGeometryFileName('wing.stl')
    scaleGeometry.mockResolvedValue({
      case_id: 'c1',
      stl_file: 'wing.stl',
      scale_factor: 0.001,
      backup: '.original/wing.stl',
      analysis: { size: [0.001, 0.001, 0.001] },
      size: [0.001, 0.001, 0.001],
    })
    render(withProviders(<GeometryScaleCard projectId="c1" />))

    expect(screen.getByText('Dimensione attuale: 2.000 × 2.000 × 2.000 m')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Fattore 0.001'))
    fireEvent.click(screen.getByText('Applica scala'))

    await waitFor(() => expect(scaleGeometry).toHaveBeenCalledWith('c1', { stl_file: 'wing.stl', factor: 0.001 }))
    expect(await screen.findByText('Scala applicata')).toBeTruthy()
    expect(screen.getByText('Nuova dimensione: 0.001 × 0.001 × 0.001 m')).toBeTruthy()
    expect(useViewportStore.getState().geometryRevision).toBe(1)
  })

  it('blocca un fattore non valido e segnala l\'errore del server', async () => {
    useWizardStore.getState().setGeometryFileName('wing.stl')
    scaleGeometry.mockRejectedValue(new Error('STL illeggibile'))
    render(withProviders(<GeometryScaleCard projectId="c1" />))

    const input = screen.getByLabelText('Fattore di scala') as HTMLInputElement
    fireEvent.change(input, { target: { value: '0' } })
    expect((screen.getByText('Applica scala').closest('button') as HTMLButtonElement).disabled).toBe(true)

    fireEvent.change(input, { target: { value: '0.5' } })
    fireEvent.click(screen.getByText('Applica scala'))

    expect(await screen.findByText('Scala non applicata')).toBeTruthy()
    expect(screen.getByText('STL illeggibile')).toBeTruthy()
    expect(useViewportStore.getState().geometryRevision).toBe(0)
  })
})

describe('GeometryStats e GeometryValidation', () => {
  afterEach(cleanup)

  it('la validazione senza problemi mostra il messaggio positivo', () => {
    render(
      <GeometryValidation validation={{ valid: true, errors: [], warnings: [], suggestions: [] }} />,
    )
    expect(screen.getByText('Geometria valida, pronta per il meshing.')).toBeTruthy()
  })

  it('le statistiche accettano una geometria senza area', () => {
    const { container } = render(
      <GeometryStats
        stats={{
          vertices: 1,
          faces: 2,
          edges: 3,
          boundingBox: { min: [0, 0, 0], max: [1, 1, 1] },
        }}
      />,
    )
    expect(container.textContent).toContain('0.000 m²')
  })
})

describe('GeometryUpload', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWizardStore.getState().reset()
    uploadGeometry.mockResolvedValue({ status: 'ok', path: 'constant/triSurface/wing.stl' })
  })
  afterEach(cleanup)

  it('carica un file STL e pulisce la lista', async () => {
    const { container } = render(withProviders(<GeometryUpload projectId="c1" />))

    const file = new File(['solid'], 'wing.stl', { type: 'model/stl' })
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } })

    expect(await screen.findByText('wing.stl')).toBeTruthy()
    expect(useWizardStore.getState().geometryFile).toBe(file)

    fireEvent.click(screen.getByText('Carica 1 file'))

    await waitFor(() => expect(uploadGeometry).toHaveBeenCalledWith('c1', file))
    expect(await screen.findByText('Upload completato')).toBeTruthy()
    expect(useWizardStore.getState().geometryFileName).toBe('wing.stl')
    expect(screen.queryByText('Carica 1 file')).toBeNull()
  })

  it('non segna la geometria del progetto se l\'upload non riesce', async () => {
    const { container } = render(withProviders(<GeometryUpload projectId="c1" />))

    const file = new File(['solid'], 'caca.STL', { type: 'model/stl' })
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } })
    expect(await screen.findByText('caca.STL')).toBeTruthy()
    expect(useWizardStore.getState().geometryFile).toBe(file)
    expect(useWizardStore.getState().geometryFileName).toBeNull()

    uploadGeometry.mockRejectedValueOnce(new Error('quota superata'))
    fireEvent.click(screen.getByText('Carica 1 file'))
    expect(await screen.findByText('Errore upload')).toBeTruthy()
    expect(useWizardStore.getState().geometryFileName).toBeNull()
    expect(screen.getByText('Carica 1 file')).toBeTruthy()
  })

  it('rimuove un file dalla lista prima dell\'upload', async () => {
    const { container } = render(withProviders(<GeometryUpload projectId="c1" />))

    const file = new File(['solid'], 'wing.obj', { type: 'model/obj' })
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } })
    await screen.findByText('wing.obj')

    fireEvent.click(container.querySelector('svg.lucide-x')!.closest('button')!)

    expect(screen.queryByText('wing.obj')).toBeNull()
    expect(screen.getByText(/Trascina i file qui/)).toBeTruthy()
  })

})

describe('GeometryAnalysis', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWizardStore.getState().reset()
    analyze.mockResolvedValue(analysis)
  })
  afterEach(cleanup)

  it('analizza l\'STL e mostra i risultati', async () => {
    useWizardStore.getState().setGeometryFileName('wing.stl')
    const { container } = render(withProviders(<GeometryAnalysis projectId="c1" />))

    fireEvent.click(screen.getByText('Analizza'))

    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1))
    expect(analyze.mock.calls[0][1]).toMatchObject({ stl_file: 'wing.stl', velocity: 10, repair: false })
    expect(await screen.findByText('La geometria non è chiusa')).toBeTruthy()
    expect(container.textContent).toContain('6.67e+5')
    expect(container.textContent).toContain('turbolento')
    expect(container.textContent).toContain('Re alto: regime turbolento')
  })

  it('applica i suggerimenti a mesh, run e fisica', async () => {
    useWizardStore.getState().setGeometryFileName('wing.stl')
    render(withProviders(<GeometryAnalysis projectId="c1" />))

    fireEvent.click(screen.getByText('Analizza'))
    const apply = await screen.findByText('Applica suggerimenti a mesh e fisica')
    fireEvent.click(apply)

    const state = useWizardStore.getState()
    expect(state.meshSettings.domainMin).toEqual([-2, -2, -2])
    expect(state.meshSettings.locationInMesh).toEqual([-2, -2, 2])
    expect(state.runSettings.velocity).toBe(10)
    expect(state.physicsConfig.turbulenceModel).toBe('kOmegaSST')
    expect(screen.getByText('Suggerimenti applicati')).toBeTruthy()
  })

  it('ripara la geometria e avvisa delle azioni', async () => {
    useWizardStore.getState().setGeometryFileName('wing.stl')
    analyze.mockResolvedValue({
      ...analysis,
      warnings: [],
      repair: {
        requested: true,
        applied: true,
        actions: ['chiuso il buco'],
        watertight_before: false,
        watertight_after: true,
      },
    })
    const { container } = render(withProviders(<GeometryAnalysis projectId="c1" />))

    fireEvent.click(screen.getByText('Ripara'))

    expect(await screen.findByText('Geometria riparata')).toBeTruthy()
    expect(container.textContent).toContain('Nessun problema rilevato nella geometria.')
    expect(container.textContent).toContain('Riparata: chiuso il buco.')
  })

  it('spiega quando l\'analisi fallisce', async () => {
    useWizardStore.getState().setGeometryFileName('wing.stl')
    analyze.mockRejectedValue(new Error('STL illeggibile'))
    render(withProviders(<GeometryAnalysis projectId="c1" />))

    fireEvent.click(screen.getByText('Analizza'))

    expect(await screen.findByText('Analisi non riuscita')).toBeTruthy()
    expect(screen.getByText('STL illeggibile')).toBeTruthy()
  })
})


describe('GeometryTransformCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWizardStore.getState().reset()
    useWizardStore.getState().setGeometryFileName('wing.stl')
    transformGeometry.mockResolvedValue({ size: [1, 1, 1], analysis: { size: [1, 1, 1] } } as any)
  })
  afterEach(cleanup)

  it('ruota e sposta la geometria chiamando il server', async () => {
    render(withProviders(<GeometryTransformCard projectId="c1" />))

    const apply = screen.getByText('Applica trasformazione').closest('button')!
    expect(apply.disabled).toBe(true)

    fireEvent.change(screen.getByLabelText('Rotazione Z (°)'), { target: { value: '45' } })
    fireEvent.change(screen.getByLabelText('Spostamento X (m)'), { target: { value: '2' } })
    expect(apply.disabled).toBe(false)

    fireEvent.click(apply)
    await waitFor(() =>
      expect(transformGeometry).toHaveBeenCalledWith('c1', {
        stl_file: 'wing.stl',
        rotate: [0, 0, 45],
        translate: [2, 0, 0],
      }),
    )
    expect(await screen.findByText('Geometria trasformata')).toBeTruthy()

    fireEvent.click(screen.getByText('Azzera'))
    expect(apply.disabled).toBe(true)
  })
})

describe('GeometryTransformCard decimali e reset', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWizardStore.getState().reset()
    useWizardStore.getState().setGeometryFileName('wing.stl')
    transformGeometry.mockResolvedValue({ size: [1, 1, 1], analysis: { size: [1, 1, 1] } } as any)
  })
  afterEach(cleanup)

  it('accetta la virgola, ignora il quarto decimale e azzera i campi dopo il successo', async () => {
    render(withProviders(<GeometryTransformCard projectId="c1" />))

    const rot = screen.getByLabelText('Rotazione Z (°)') as HTMLInputElement
    const apply = screen.getByText('Applica trasformazione').closest('button') as HTMLButtonElement
    fireEvent.change(rot, { target: { value: '2,435' } })
    expect(apply.disabled).toBe(false)
    fireEvent.change(rot, { target: { value: '2,4355' } })
    fireEvent.blur(rot)
    expect(rot.value).toBe('2.435')

    fireEvent.click(apply)
    await waitFor(() =>
      expect(transformGeometry).toHaveBeenCalledWith('c1', {
        stl_file: 'wing.stl',
        rotate: [0, 0, 2.435],
        translate: [0, 0, 0],
      }),
    )
    expect(await screen.findByText('Geometria trasformata')).toBeTruthy()
    await waitFor(() => expect(rot.value).toBe('0'))
    expect(apply.disabled).toBe(true)
  })
})
