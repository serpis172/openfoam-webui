// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/api/mesh', () => ({ meshApi: { generate: vi.fn(), report: vi.fn() } }))
vi.mock('@/api/runs', () => ({ runsApi: { status: vi.fn(), list: vi.fn() } }))
vi.mock('@/api/projects', () => ({ projectsApi: { updateConfig: vi.fn() } }))
vi.mock('@/lib/configMapping', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/configMapping')>()
  return { ...actual, buildCaseConfig: vi.fn(() => ({ stub: true })) }
})

import { meshApi } from '@/api/mesh'
import { runsApi } from '@/api/runs'
import { projectsApi } from '@/api/projects'
import { MeshSettingsForm } from '@/features/mesh/MeshSettingsForm'
import { MeshQuality } from '@/features/mesh/MeshQuality'
import { MeshPage } from '@/features/mesh/MeshPage'
import { ToastProvider } from '@/hooks/useToast'
import { useWizardStore } from '@/stores/wizardStore'
import { useProjectStore } from '@/stores/projectStore'
import { useMeshJobStore } from '@/stores/meshJobStore'

const generate = vi.mocked(meshApi.generate)
const report = vi.mocked(meshApi.report)
const status = vi.mocked(runsApi.status)
const listRuns = vi.mocked(runsApi.list)
const updateConfig = vi.mocked(projectsApi.updateConfig)

function FormHarness() {
  const settings = useWizardStore((s) => s.meshSettings)
  const onChange = useWizardStore((s) => s.setMeshSettings)
  return <MeshSettingsForm settings={settings} onChange={onChange} />
}

function trashButtons(container: HTMLElement) {
  return Array.from(container.querySelectorAll('svg.lucide-trash-2')).map(
    (icon) => icon.closest('button') as HTMLButtonElement,
  )
}

describe('MeshSettingsForm', () => {
  beforeEach(() => useWizardStore.getState().reset())
  afterEach(cleanup)

  it('cambia tipo mesh, dimensione e dominio cfMesh', () => {
    render(<FormHarness />)

    fireEvent.click(screen.getByText('snappyHexMesh'))
    expect(useWizardStore.getState().meshSettings.meshType).toBe('snappyHexMesh')

    fireEvent.click(screen.getByText('blockMesh'))
    fireEvent.click(screen.getByText('2D'))
    expect(useWizardStore.getState().meshSettings).toMatchObject({ meshType: 'blockMesh', dimension: '2d' })
    fireEvent.click(screen.getByText('3D'))
    expect(useWizardStore.getState().meshSettings.dimension).toBe('3d')

    fireEvent.click(screen.getByText('cfMesh'))
    fireEvent.click(screen.getByText('Esterno'))
    expect(useWizardStore.getState().meshSettings).toMatchObject({
      meshType: 'cfMesh',
      dimension: '3d',
      cfmeshDomain: 'external',
    })
    expect(screen.getByText('Il fluido attorno all\'oggetto (aerodinamica)')).toBeTruthy()
  })

  it('lo slider della cella base ricalcola le celle del dominio', () => {
    const { container } = render(<FormHarness />)

    const size = container.querySelectorAll<HTMLInputElement>('input[type="range"]')[0]
    fireEvent.change(size, { target: { value: '0.5' } })

    expect(useWizardStore.getState().meshSettings.globalSize).toBe(0.5)
    expect(useWizardStore.getState().meshSettings.cells).toEqual([12, 4, 4])
    expect(screen.getByText(/Celle calcolate sul dominio attuale: 12 × 4 × 4/)).toBeTruthy()
  })

  it('accetta il seed solo con tre numeri validi e segnala il punto fuori dominio', () => {
    useWizardStore.getState().setMeshSettings({ meshType: 'snappyHexMesh' })
    const { container } = render(<FormHarness />)

    const seed = container.querySelector<HTMLInputElement>('input[aria-describedby="seed-help"]')!
    fireEvent.change(seed, { target: { value: '99 99 99' } })
    expect(useWizardStore.getState().meshSettings.locationInMesh).toEqual([99, 99, 99])
    expect(screen.getByText('Il punto è fuori dal dominio: snappyHexMesh fallirebbe.')).toBeTruthy()

    fireEvent.change(seed, { target: { value: 'non un punto' } })
    expect(useWizardStore.getState().meshSettings.locationInMesh).toEqual([99, 99, 99])

    fireEvent.change(seed, { target: { value: '0 0 0' } })
    expect(screen.getByText(/Deve stare nel fluido/)).toBeTruthy()
  })

  it('aggiunge, aggiorna e rimuove le fasce di raffinamento', () => {
    useWizardStore.getState().setMeshSettings({ meshType: 'snappyHexMesh' })
    const { container } = render(<FormHarness />)

    fireEvent.click(screen.getByText('Aggiungi fascia'))
    let distances = useWizardStore.getState().meshSettings.refinementDistances
    expect(distances).toHaveLength(1)
    expect(distances[0].level).toBe(2)

    const numbers = container.querySelectorAll<HTMLInputElement>('input[type="number"]')
    // primo input numerico visibile: distanza, poi livello
    fireEvent.change(numbers[0], { target: { value: '0.25' } })
    distances = useWizardStore.getState().meshSettings.refinementDistances
    expect(distances[0].distance).toBe(0.25)

    fireEvent.change(numbers[1], { target: { value: '5' } })
    expect(useWizardStore.getState().meshSettings.refinementDistances[0].level).toBe(5)

    fireEvent.click(trashButtons(container)[0])
    expect(useWizardStore.getState().meshSettings.refinementDistances).toHaveLength(0)
  })

  it('aggiunge, rinomina e rimuove i box di raffinamento', () => {
    useWizardStore.getState().setMeshSettings({ meshType: 'snappyHexMesh' })
    const { container } = render(<FormHarness />)

    fireEvent.click(screen.getByText('Aggiungi box'))
    const boxes = useWizardStore.getState().meshSettings.refinementBoxes
    expect(boxes).toHaveLength(1)
    expect(boxes[0].name).toBe('region1')

    const nameInput = container.querySelector<HTMLInputElement>('input[value="region1"]')!
    fireEvent.change(nameInput, { target: { value: 'scia!' } })
    expect(useWizardStore.getState().meshSettings.refinementBoxes[0].name).toBe('scia')

    const minInput = Array.from(container.querySelectorAll<HTMLInputElement>('input')).find(
      (i) => i.value === '-0.3 -0.5 -0.5',
    )!
    fireEvent.change(minInput, { target: { value: '0 0 0' } })
    expect(useWizardStore.getState().meshSettings.refinementBoxes[0].min).toEqual([0, 0, 0])

    fireEvent.click(trashButtons(container)[0])
    expect(useWizardStore.getState().meshSettings.refinementBoxes).toHaveLength(0)
  })

  it('aggiorna dominio, boundary layers e processori', () => {
    useWizardStore.getState().setMeshSettings({ meshType: 'snappyHexMesh' })
    const { container } = render(<FormHarness />)

    for (const axis of ['x', 'y', 'z']) {
      const input = container.querySelector<HTMLInputElement>(`#mesh-domain-min-${axis}`)!
      fireEvent.change(input, { target: { value: '-2' } })
    }
    expect(useWizardStore.getState().meshSettings.domainMin).toEqual([-2, -2, -2])

    const ranges = container.querySelectorAll<HTMLInputElement>('input[type="range"]')
    // celle base, raffinamento superficie, raffinamento volume, boundary layers, growth ratio, processori
    fireEvent.change(ranges[1], { target: { value: '6' } })
    expect(useWizardStore.getState().meshSettings.surfaceRefinement).toBe(6)
    fireEvent.change(ranges[2], { target: { value: '4' } })
    expect(useWizardStore.getState().meshSettings.volumeRefinement).toBe(4)
    fireEvent.change(ranges[3], { target: { value: '7' } })
    expect(useWizardStore.getState().meshSettings.boundaryLayers).toBe(7)
    fireEvent.change(ranges[4], { target: { value: '1.5' } })
    expect(useWizardStore.getState().meshSettings.growthRatio).toBe(1.5)
    fireEvent.change(ranges[5], { target: { value: '12' } })
    expect(useWizardStore.getState().meshSettings.processors).toBe(12)
  })

  it('avvisa quando la mesh stimata è molto grande', () => {
    useWizardStore.getState().setMeshSettings({ cells: [600, 600, 600] })
    render(<FormHarness />)

    expect(screen.getByText(/Mesh molto grande/)).toBeTruthy()
  })

  it('seleziona il dominio interno di cfMesh e aggiorna spessore e dominio', () => {
    useWizardStore.getState().setMeshSettings({ meshType: 'cfMesh' })
    render(<FormHarness />)
    fireEvent.click(screen.getByText('Interno'))
    expect(useWizardStore.getState().meshSettings.cfmeshDomain).toBe('internal')

    cleanup()
    useWizardStore.getState().setMeshSettings({ meshType: 'snappyHexMesh' })
    const { container } = render(<FormHarness />)
    const firstLayer = container.querySelector<HTMLInputElement>('input[step="0.0001"]')!
    fireEvent.change(firstLayer, { target: { value: '0.01' } })
    expect(useWizardStore.getState().meshSettings.firstLayerThickness).toBe(0.01)

    const maxX = container.querySelector<HTMLInputElement>('#mesh-domain-max-x')!
    const maxY = container.querySelector<HTMLInputElement>('#mesh-domain-max-y')!
    const maxZ = container.querySelector<HTMLInputElement>('#mesh-domain-max-z')!
    fireEvent.change(maxX, { target: { value: '2' } })
    fireEvent.change(maxY, { target: { value: '3' } })
    fireEvent.change(maxZ, { target: { value: '4' } })
    expect(useWizardStore.getState().meshSettings.domainMax).toEqual([2, 3, 4])
    fireEvent.change(maxX, { target: { value: 'x' } })
    expect(useWizardStore.getState().meshSettings.domainMax).toEqual([2, 3, 4])
    const minX = container.querySelector<HTMLInputElement>('#mesh-domain-min-x')!
    fireEvent.change(minX, { target: { value: 'non valido' } })
    expect(useWizardStore.getState().meshSettings.domainMin).toEqual([-1, -1, -1])
  })

  it('in 2D mostra solo X e Y e uno spessore Z con una sola cella', () => {
    useWizardStore.getState().setMeshSettings({ dimension: '2d' })
    const { container } = render(<FormHarness />)

    expect(container.querySelector('#mesh-domain-min-x')).toBeTruthy()
    expect(container.querySelector('#mesh-domain-min-y')).toBeTruthy()
    expect(container.querySelector('#mesh-domain-min-z')).toBeNull()
    expect(container.querySelector('#mesh-domain-max-z')).toBeNull()
    fireEvent.change(container.querySelector('#mesh-domain-thickness')!, { target: { value: '5' } })
    expect(useWizardStore.getState().meshSettings.domainMax[2]).toBe(4)
    expect(useWizardStore.getState().meshSettings.cells[2]).toBe(1)
  })

  it('sceglie forme dominio predefinite solo in 3D con blockMesh', () => {
    render(<FormHarness />)

    fireEvent.click(screen.getByText('Cilindro (asse X)'))
    expect(useWizardStore.getState().meshSettings).toMatchObject({
      domainShape: 'cylinder',
      dimension: '3d',
      meshType: 'blockMesh',
    })

    const button2d = screen.getByText('2D').closest('button')!
    expect(button2d.disabled).toBe(true)

    fireEvent.click(screen.getByText('Rettangolo / Parallelepipedo'))
    expect(useWizardStore.getState().meshSettings.domainShape).toBe('box')
    expect(button2d.disabled).toBe(false)
    fireEvent.click(screen.getByText('2D'))
    expect(useWizardStore.getState().meshSettings.dimension).toBe('2d')
  })

  it('aggiorna fasce e box con valori validi e non validi', () => {
    useWizardStore.getState().setMeshSettings({
      meshType: 'snappyHexMesh',
      refinementDistances: [
        { distance: 0.1, level: 3 },
        { distance: 0.2, level: 2 },
      ],
      refinementBoxes: [
        { name: 'box1', min: [0, 0, 0], max: [1, 1, 1], level: 2 },
        { name: 'box2', min: [0, 0, 0], max: [1, 1, 1], level: 2 },
      ],
    })
    const { container } = render(<FormHarness />)

    const numbers = container.querySelectorAll<HTMLInputElement>('input[type="number"]')
    // distanza1, livello1, distanza2, livello2, poi il livello dei box
    fireEvent.change(numbers[2], { target: { value: '0.5' } })
    expect(useWizardStore.getState().meshSettings.refinementDistances[1].distance).toBe(0.5)
    fireEvent.change(numbers[3], { target: { value: '4' } })
    expect(useWizardStore.getState().meshSettings.refinementDistances[1].level).toBe(4)
    fireEvent.change(numbers[2], { target: { value: '' } })
    expect(useWizardStore.getState().meshSettings.refinementDistances[1].distance).toBe(0.01)
    fireEvent.change(numbers[3], { target: { value: '' } })
    expect(useWizardStore.getState().meshSettings.refinementDistances[1].level).toBe(0)

    const nameInput = container.querySelector<HTMLInputElement>('input[value="box1"]')!
    const box = nameInput.parentElement!.parentElement as HTMLElement
    const boxInputs = box.querySelectorAll<HTMLInputElement>('input')
    fireEvent.change(boxInputs[1], { target: { value: '5' } })
    expect(useWizardStore.getState().meshSettings.refinementBoxes[0].level).toBe(5)
    fireEvent.change(boxInputs[2], { target: { value: '0 0 0' } })
    expect(useWizardStore.getState().meshSettings.refinementBoxes[0].min).toEqual([0, 0, 0])
    fireEvent.change(boxInputs[2], { target: { value: 'x' } })
    expect(useWizardStore.getState().meshSettings.refinementBoxes[0].min).toEqual([0, 0, 0])
    fireEvent.change(boxInputs[3], { target: { value: '2 2 2' } })
    expect(useWizardStore.getState().meshSettings.refinementBoxes[0].max).toEqual([2, 2, 2])
    fireEvent.change(boxInputs[3], { target: { value: 'x' } })
    expect(useWizardStore.getState().meshSettings.refinementBoxes[0].max).toEqual([2, 2, 2])
  })

  it('aggiunge una seconda fascia sotto il livello della precedente', () => {
    useWizardStore.getState().setMeshSettings({ meshType: 'snappyHexMesh' })
    render(<FormHarness />)

    fireEvent.click(screen.getByText('Aggiungi fascia'))
    fireEvent.click(screen.getByText('Aggiungi fascia'))

    const distances = useWizardStore.getState().meshSettings.refinementDistances
    expect(distances).toHaveLength(2)
    expect(distances[1].level).toBe(distances[0].level - 1)
  })
})

describe('MeshQuality', () => {
  afterEach(cleanup)

  it('mostra l\'attesa durante il meshing', () => {
    render(<MeshQuality isGenerating />)
    expect(screen.getByText(/Meshing in corso/)).toBeTruthy()
  })

  it('spiega quando non c\'è una mesh', () => {
    render(<MeshQuality isGenerating={false} />)
    expect(screen.getByText('Nessuna mesh generata')).toBeTruthy()
  })

  it('mostra i dati di checkMesh e l\'avviso sulle soglie', () => {
    const { container } = render(
      <MeshQuality
        isGenerating={false}
        report={{
          status: 'ready',
          meshType: 'blockMesh',
          hasPreview: true,
          issues: [],
          quality: {
            cells: 24000,
            points: 26000,
            faces: 72000,
            maxSkewness: 5,
            maxNonOrthogonality: 70,
            maxAspectRatio: 12,
            estimatedMemory: 'N/D',
            estimatedRuntime: 'N/D',
          },
        }}
      />,
    )

    expect(container.textContent).toContain('24,000')
    expect(container.textContent).toContain('blockMesh')
    expect(container.textContent).toContain('Aspect ratio max')
    expect(screen.getByText(/Qualità mesh borderline/)).toBeTruthy()
    expect(screen.getByText(/Stima memoria\/tempo di calcolo non disponibile/)).toBeTruthy()
  })

  it('dichiara la qualità nella norma quando i valori sono bassi', () => {
    render(
      <MeshQuality
        isGenerating={false}
        report={{
          status: 'ready',
          hasPreview: true,
          issues: [],
          quality: {
            cells: 10,
            points: 10,
            faces: 30,
            maxSkewness: 1,
            maxNonOrthogonality: 20,
            maxAspectRatio: 0,
            estimatedMemory: '1 MB',
            estimatedRuntime: '1 s',
          },
        }}
      />,
    )

    expect(screen.getByText('Qualità nella norma per un solver RANS.')).toBeTruthy()
  })
})

describe('MeshPage', () => {
  function renderPage() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MeshPage />
        </ToastProvider>
      </QueryClientProvider>,
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    useWizardStore.getState().reset()
    useMeshJobStore.setState({ jobs: {} })
    useProjectStore.getState().setCurrentProject({
      id: 'c1',
      name: 'Caso',
      solver: 'simpleFoam',
      status: 'ready',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      tags: [],
    })
    report.mockResolvedValue({ status: 'not_generated', hasPreview: false, issues: [] })
    generate.mockResolvedValue({ job_id: 'j1', case_id: 'c1' })
    status.mockResolvedValue({ job_id: 'j1', state: 'SUCCESS', info: {} })
    listRuns.mockResolvedValue([])
    updateConfig.mockResolvedValue({ status: 'ok' })
  })

  afterEach(cleanup)

  it('disabilita la generazione senza progetto', async () => {
    useProjectStore.getState().setCurrentProject(null)
    renderPage()

    const button = screen.getByText('Genera Mesh').closest('button') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    await waitFor(() => expect(report).not.toHaveBeenCalled())
    expect(screen.getByText('Nessuna mesh generata')).toBeTruthy()
  })

  it('segnala una mesh non utilizzabile con i problemi di checkMesh', async () => {
    report.mockResolvedValue({
      status: 'ready',
      hasPreview: false,
      issues: ['celle a volume negativo'],
      valid: false,
    })
    renderPage()

    expect(await screen.findByText('La mesh generata non è utilizzabile')).toBeTruthy()
    expect(screen.getByText('celle a volume negativo')).toBeTruthy()
  })

  it('salva la config e avvia il job di meshing', async () => {
    renderPage()

    fireEvent.click(screen.getByText('Genera Mesh'))

    await waitFor(() => expect(updateConfig).toHaveBeenCalledWith('c1', { stub: true }))
    await waitFor(() => expect(generate).toHaveBeenCalledWith('c1', 4))
    expect(await screen.findByText('Mesh generata')).toBeTruthy()
    await waitFor(() => expect(status).toHaveBeenCalledWith('j1'))
  })

  it('mostra la barra di avanzamento del meshing', async () => {
    status.mockResolvedValue({
      job_id: 'j1',
      state: 'STARTED',
      info: { step: 'snappyHexMesh' },
      progress: 42,
      started_at: new Date().toISOString(),
    })
    renderPage()

    fireEvent.click(screen.getByText('Genera Mesh'))

    await screen.findByRole('progressbar')
    await waitFor(() => expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('42'))
    expect(screen.getByText('Generazione mesh')).toBeTruthy()
    expect(screen.getByText("Ritagliamo la mesh attorno all'oggetto.")).toBeTruthy()
    expect(screen.getByText(/Tempo trascorso:/)).toBeTruthy()
    expect(screen.getByText('Fase: snappyHexMesh')).toBeTruthy()
  })

  it('avvisa quando il meshing fallisce', async () => {
    status.mockResolvedValue({ job_id: 'j1', state: 'FAILURE', info: {} })
    renderPage()

    fireEvent.click(screen.getByText('Genera Mesh'))

    expect(await screen.findByText('Meshing fallito')).toBeTruthy()
  })

  it('mostra il messaggio quando la generazione non parte', async () => {
    generate.mockRejectedValue(new Error('coda piena'))
    renderPage()

    fireEvent.click(screen.getByText('Genera Mesh'))

    expect(await screen.findByText('Impossibile avviare il meshing')).toBeTruthy()
    expect(screen.getByText('coda piena')).toBeTruthy()
  })

  it('riprende il job di meshing persistito e mostra log e worker offline', async () => {
    useMeshJobStore.setState({ jobs: { c1: { jobId: 'j9', startedAt: new Date().toISOString() } } })
    status.mockResolvedValue({
      job_id: 'j9',
      state: 'PENDING',
      status: 'queued',
      info: { step: 'blockMesh' },
      log_tail: ['Building mesh', 'riga di log'],
      worker_online: false,
    })
    const { unmount } = renderPage()

    expect(screen.getByText('Generazione…')).toBeTruthy()
    expect(await screen.findByTestId('job-log-tail')).toBeTruthy()
    expect(screen.getByText(/Worker non attivo/)).toBeTruthy()
    expect(status).toHaveBeenCalledWith('j9')

    unmount()
    renderPage()
    expect(screen.getByText('Generazione…')).toBeTruthy()
  })

  it('adotta un job di meshing attivo dallo storico del caso', async () => {
    listRuns.mockResolvedValue([
      { id: 'jm', projectId: 'c1', kind: 'mesh', status: 'queued', startedAt: '2026-01-01T00:00:00Z' } as any,
    ])
    status.mockResolvedValue({ job_id: 'jm', state: 'STARTED', status: 'meshing', info: {} })
    renderPage()

    expect(await screen.findByText('Generazione…')).toBeTruthy()
    await waitFor(() => expect(status).toHaveBeenCalledWith('jm'))
  })

  it('salva job e avvio nel localStorage', () => {
    useMeshJobStore.getState().setJob('c1', { jobId: 'j1', startedAt: 'x' })
    expect(JSON.parse(localStorage.getItem('ofw.meshJobs') || '{}').c1.jobId).toBe('j1')
    useMeshJobStore.getState().clearJob('c1')
    expect(JSON.parse(localStorage.getItem('ofw.meshJobs') || '{}').c1).toBeUndefined()
  })
})
