// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/api/runs', () => ({
  runsApi: { list: vi.fn(), start: vi.fn(), cancel: vi.fn(), remove: vi.fn() },
}))
vi.mock('@/api/projects', () => ({ projectsApi: { updateConfig: vi.fn() } }))
vi.mock('@/features/simulation/RunMonitoring', () => ({ RunMonitoring: () => null }))
vi.mock('@/features/simulation/ForcesCard', () => ({ ForcesCard: () => null }))
vi.mock('@/lib/configMapping', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/configMapping')>()
  return { ...actual, buildCaseConfig: vi.fn(() => ({ stub: true })) }
})

import { runsApi } from '@/api/runs'
import { projectsApi } from '@/api/projects'
import { buildCaseConfig, ConfigMappingError } from '@/lib/configMapping'
import { RunSettingsCard } from '@/features/simulation/RunSettingsCard'
import { FunctionObjectsCard } from '@/features/simulation/FunctionObjectsCard'
import { RunsPage } from '@/features/simulation/RunsPage'
import { ToastProvider } from '@/hooks/useToast'
import { useWizardStore } from '@/stores/wizardStore'
import { useProjectStore } from '@/stores/projectStore'

const list = vi.mocked(runsApi.list)
const start = vi.mocked(runsApi.start)
const updateConfig = vi.mocked(projectsApi.updateConfig)

describe('RunSettingsCard', () => {
  beforeEach(() => useWizardStore.getState().reset())
  afterEach(cleanup)

  it('modifica i parametri di esecuzione', () => {
    const { container } = render(<RunSettingsCard />)

    fireEvent.change(screen.getByLabelText('Velocità ingresso (m/s)'), { target: { value: '25' } })
    expect(useWizardStore.getState().runSettings.velocity).toBe(25)

    fireEvent.change(screen.getByLabelText('Iterazioni'), { target: { value: '500' } })
    expect(useWizardStore.getState().runSettings.endTime).toBe(500)

    fireEvent.change(screen.getByLabelText('Scrivi ogni (iter.)'), { target: { value: '50' } })
    expect(useWizardStore.getState().runSettings.writeInterval).toBe(50)

    fireEvent.change(screen.getByLabelText('Passo Δt'), { target: { value: '0.5' } })
    expect(useWizardStore.getState().runSettings.deltaT).toBe(0.5)

    fireEvent.click(screen.getByLabelText(/Riparti da zero/))
    expect(useWizardStore.getState().runSettings.cleanStart).toBe(false)
    expect(container.textContent).toContain('Riparti da zero')
  })

  it('mostra le etichette del transitorio e l\'acceleratore GPU', () => {
    useWizardStore.getState().setPhysicsConfig({ analysisType: 'transient' })
    const { container } = render(<RunSettingsCard />)

    expect(screen.getByLabelText('Tempo finale (s)')).toBeTruthy()
    expect(screen.getByLabelText('Intervallo scrittura (s)')).toBeTruthy()
    expect(container.textContent).not.toContain('Sperimentale')

    const gpu = container.querySelector('select') as HTMLSelectElement
    fireEvent.change(gpu, { target: { value: 'cuda' } })
    expect(useWizardStore.getState().runSettings.gpuExecutor).toBe('cuda')
    expect(screen.getByText(/Sperimentale: richiede l'immagine worker con OGL/)).toBeTruthy()
  })
})

describe('FunctionObjectsCard', () => {
  beforeEach(() => {
    useWizardStore.getState().reset()
    useWizardStore.getState().setBoundaryConditions([
      { id: 'b1', name: 'Pareti', patchName: 'walls', type: 'wall', parameters: {}, faceIds: [], color: '#000', valid: true, errors: [] },
      { id: 'b2', name: 'Inlet', patchName: 'inlet', type: 'velocityInlet', parameters: {}, faceIds: [], color: '#000', valid: true, errors: [] },
    ])
  })
  afterEach(cleanup)

  it('aggiunge forze sulle pareti e sonde', () => {
    const { container } = render(<FunctionObjectsCard />)

    expect(container.textContent).toContain('Nessun oggetto configurato')

    fireEvent.click(screen.getByText('+ Forze'))
    let fo = useWizardStore.getState().functionObjects
    expect(fo).toHaveLength(1)
    expect(fo[0]).toMatchObject({ type: 'forces', name: 'forces', patches: ['walls'], rho: 1.225 })

    fireEvent.click(screen.getByText('+ Sonde'))
    fo = useWizardStore.getState().functionObjects
    expect(fo).toHaveLength(2)
    expect(fo[1]).toMatchObject({ type: 'probes', name: 'probes2', fields: ['U', 'p'] })
    expect(container.querySelector('input[value="probes2"]')).toBeTruthy()
  })

  it('aggiorna e rimuove un oggetto', () => {
    const { container } = render(<FunctionObjectsCard />)
    fireEvent.click(screen.getByText('+ Forze'))

    const patchInput = container.querySelector('input[value="walls"]') as HTMLInputElement
    fireEvent.change(patchInput, { target: { value: 'walls, body' } })
    expect(useWizardStore.getState().functionObjects[0].patches).toEqual(['walls', 'body'])

    const rhoInput = container.querySelector<HTMLInputElement>('input[type="number"]')!
    fireEvent.change(rhoInput, { target: { value: '1' } })
    expect(useWizardStore.getState().functionObjects[0].rho).toBe(1)

    const nameInput = container.querySelector<HTMLInputElement>('input[value="forces"]')!
    fireEvent.change(nameInput, { target: { value: 'drag' } })
    expect(useWizardStore.getState().functionObjects[0].name).toBe('drag')

    fireEvent.click(screen.getByText('Rimuovi'))
    expect(useWizardStore.getState().functionObjects).toHaveLength(0)
  })

  it('modifica campi e posizioni delle sonde', () => {
    const { container } = render(<FunctionObjectsCard />)
    fireEvent.click(screen.getByText('+ Sonde'))

    const fieldsInput = container.querySelector<HTMLInputElement>('input[value="U, p"]')!
    fireEvent.change(fieldsInput, { target: { value: 'p, k' } })
    expect(useWizardStore.getState().functionObjects[0].fields).toEqual(['p', 'k'])

    const positions = container.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.change(positions, { target: { value: '0 0 0\n1 2 3\nnon valido' } })
    expect(useWizardStore.getState().functionObjects[0].probe_locations).toEqual([
      [0, 0, 0],
      [1, 2, 3],
    ])
  })
})

describe('RunsPage', () => {
  function renderPage() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <RunsPage />
        </ToastProvider>
      </QueryClientProvider>,
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    useWizardStore.getState().reset()
    useProjectStore.getState().setCurrentProject({
      id: 'c1',
      name: 'Caso',
      solver: 'simpleFoam',
      status: 'ready',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      tags: [],
    })
    list.mockResolvedValue([
      {
        id: 'run-1',
        projectId: 'c1',
        status: 'completed',
        progress: 0,
        currentStep: 'simpleFoam',
        cores: 4,
      },
    ])
    start.mockResolvedValue({ job_id: 'j9', case_id: 'c1' })
    updateConfig.mockResolvedValue({ status: 'ok' })
    vi.mocked(runsApi.cancel).mockResolvedValue({ status: 'ok' })
    vi.mocked(runsApi.remove).mockResolvedValue({ status: 'ok', case_id: 'c1', run_id: 'run-1' })
  })

  afterEach(cleanup)

  it('mostra lo storico e i parametri', async () => {
    const { container } = renderPage()

    expect(await screen.findByText('run-1')).toBeTruthy()
    expect(container.textContent).toContain('Parametri di esecuzione')
    expect(container.textContent).toContain('Oggetti di funzione (forze / sonde)')
    expect(list).toHaveBeenCalledWith('c1')
  })

  it('salva la config e avvia la simulazione', async () => {
    renderPage()

    fireEvent.click(screen.getByText('Avvia'))

    await waitFor(() => expect(updateConfig).toHaveBeenCalledWith('c1', { stub: true }))
    await waitFor(() => expect(start).toHaveBeenCalledWith('c1', 4))
    expect(await screen.findByText('Simulazione avviata')).toBeTruthy()
    expect(screen.getByText('Job ID: j9')).toBeTruthy()
  })

  it('spiega quando la simulazione non parte', async () => {
    start.mockRejectedValue(new Error('worker occupato'))
    renderPage()

    fireEvent.click(screen.getByText('Avvia'))

    expect(await screen.findByText('Impossibile avviare la simulazione')).toBeTruthy()
    expect(screen.getByText('worker occupato')).toBeTruthy()
  })

  it('mostra la barra di avanzamento della run attiva', async () => {
    list.mockResolvedValue([
      { id: 'run-2', projectId: 'c1', status: 'running', progress: 63, currentStep: 'simpleFoam', cores: 4 },
    ])
    renderPage()

    const bar = await screen.findByRole('progressbar')
    expect(bar.getAttribute('aria-valuenow')).toBe('63')
    expect(screen.getByText('Simulazione in corso')).toBeTruthy()
    expect(screen.getByText('Il solver simpleFoam calcola il flusso.')).toBeTruthy()
  })

  it('aggiorna a mano lo storico', async () => {
    renderPage()
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByTitle('Aggiorna'))

    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  })

  it('annulla una run in corso e ricarica lo storico', async () => {
    list.mockResolvedValue([
      { id: 'run-2', projectId: 'c1', status: 'running', progress: 10, currentStep: 'simpleFoam', cores: 4 },
    ])
    renderPage()
    await screen.findByText('run-2')

    fireEvent.click(screen.getByTitle('Annulla simulazione'))
    await waitFor(() => expect(runsApi.cancel).toHaveBeenCalledWith('run-2'))
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThanOrEqual(1))
  })

  it('elimina una run conclusa dallo storico', async () => {
    renderPage()
    await screen.findByText('run-1')

    fireEvent.click(screen.getByTitle('Elimina dallo storico'))
    fireEvent.click(screen.getByText('Elimina run'))
    await waitFor(() => expect(runsApi.remove).toHaveBeenCalledWith('c1', 'run-1'))
  })

  it('mostra il messaggio di ConfigMappingError', async () => {
    vi.mocked(buildCaseConfig).mockImplementationOnce(() => {
      throw new ConfigMappingError('config non valida')
    })
    renderPage()

    fireEvent.click(screen.getByText('Avvia'))
    expect(await screen.findByText('Impossibile avviare la simulazione')).toBeTruthy()
    expect(screen.getByText('config non valida')).toBeTruthy()
  })

  it('mostra il caricamento mentre la simulazione parte', async () => {
    start.mockReturnValueOnce(new Promise(() => {}))
    const { container } = renderPage()

    fireEvent.click(screen.getByText('Avvia'))
    await waitFor(() => expect(container.querySelector('.animate-spin')).toBeTruthy())
  })
})
