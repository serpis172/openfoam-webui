// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Dashboard } from '@/features/projects/Dashboard'
import { projectsApi } from '@/api/projects'
import { get } from '@/api/client'
import { useUIStore } from '@/stores/uiStore'
import type { Project } from '@/types/project'

vi.mock('@/api/projects', () => ({
  projectsApi: { list: vi.fn(), summary: vi.fn() },
}))
vi.mock('@/api/client', () => ({
  get: vi.fn(),
  formatApiError: (e: unknown) => String((e as Error)?.message ?? e),
}))
vi.mock('@/features/projects/CreateProjectModal', () => ({
  CreateProjectModal: () => null,
}))
vi.mock('@/features/projects/ProjectCard', () => ({
  ProjectCard: ({ project }: { project: Project }) => <div>{project.name}</div>,
}))

const list = vi.mocked(projectsApi.list)
const summary = vi.mocked(projectsApi.summary)
const getMock = vi.mocked(get)

const project: Project = {
  id: 'c1',
  name: 'Ala A320',
  description: 'Prova',
  solver: 'simpleFoam',
  status: 'ready',
  createdAt: '2026-12-19T10:00:00Z',
  updatedAt: '2026-12-19T10:00:00Z',
  tags: [],
}

function renderDashboard(entry = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    useUIStore.getState().setLanguage('it')
    useUIStore.setState({ createProjectOpen: false, commandPaletteOpen: false })
    list.mockResolvedValue({ items: [project], total: 1, page: 1, size: 6 })
    summary.mockResolvedValue({
      total: 1,
      running: [{
        case_id: 'c1', case_name: 'Ala A320', run_id: 'r1', kind: 'run',
        status: 'running', step: 'simpleFoam', started_at: '2026-12-19T10:00:00Z',
      }],
    })
    getMock.mockImplementation(async (url: string) => {
      if (url === '/meta/resources') {
        return {
          timestamp: '2026-12-19T10:00:00Z',
          cpu: {
            total_percent: 37.5, physical_cpus: 2, core_count: 8,
            cores: [{ id: 0, package: 0, percent: 12.5 }],
            packages: [
              { id: 0, percent: 30, core_count: 4, cores: [{ id: 0, package: 0, percent: 12.5 }, { id: 1, package: 0, percent: 47.5 }], temperature_c: 52, power_w: 65 },
              { id: 1, percent: 45, core_count: 4, cores: [{ id: 4, package: 1, percent: 45 }], temperature_c: 55, power_w: 70 },
            ],
            temperature_c: 55, power_w: 135,
          },
          memory: { total_mb: 16384, used_mb: 8192, percent: 50, swap_total_mb: 0, swap_used_mb: 0 },
          gpus: [{ index: 0, name: 'NVIDIA RTX Test', utilization_percent: 22, memory_used_mb: 1024, memory_total_mb: 8192, temperature_c: 61, power_w: 88 }],
          disk: { total_mb: 100000, free_mb: 42000, used_percent: 58 },
        } as never
      }
      return {
        status: 'ok', redis: true, worker: true, queue: 0,
        disk: { free_mb: 1000, total_mb: 2000, used_percent: 42 },
      } as never
    })
  })

  afterEach(cleanup)

  it('con progetti mostra recenti, run in corso, azioni e stato sistema senza percorso rapido', async () => {
    const { container } = renderDashboard()

    expect(await screen.findByText('Progetti recenti')).toBeTruthy()
    expect(await screen.findByText('Run in corso')).toBeTruthy()
    expect(screen.getByText('Azioni rapide')).toBeTruthy()
    expect(screen.getByText('Stato del sistema')).toBeTruthy()
    expect(screen.queryByText('Percorso rapido')).toBeNull()
    expect(screen.getByText(/Temperatura/)).toBeTruthy()
    expect(screen.getByText(/Potenza/)).toBeTruthy()
    expect(screen.queryByText('Dalla geometria ai risultati, in tre passi.')).toBeNull()

    const runLink = container.querySelector('a[href="/projects/c1/runs"]')
    expect(runLink).toBeTruthy()
    expect(await screen.findByText('42%')).toBeTruthy()
    expect(screen.getByText('simpleFoam')).toBeTruthy()
  })

  it('senza progetti mostra il riquadro iniziale grande e nessuna sezione di progetto', async () => {
    list.mockResolvedValue({ items: [], total: 0, page: 1, size: 6 })
    summary.mockResolvedValue({ total: 0, running: [] })
    renderDashboard()

    expect(await screen.findByText('Dalla geometria ai risultati, in tre passi.')).toBeTruthy()
    expect(screen.getByText('Crea il tuo primo progetto')).toBeTruthy()
    expect(screen.queryByText('Progetti recenti')).toBeNull()
    expect(screen.queryByText('Run in corso')).toBeNull()
    expect(screen.queryByText('Azioni rapide')).toBeNull()
  })

  it('mostra il monitoraggio risorse: CPU multi-CPU, RAM, GPU e disco', async () => {
    renderDashboard()
    expect(await screen.findByText('Risorse')).toBeTruthy()
    expect(await screen.findByText('37.5%')).toBeTruthy()
    expect(screen.getByText('50.0%')).toBeTruthy()
    expect(screen.getByText('NVIDIA RTX Test')).toBeTruthy()
    expect(screen.getByText('22.0%')).toBeTruthy()
    expect(screen.getByText('Package 0')).toBeTruthy()
    expect(screen.getByText('Package 1')).toBeTruthy()
    expect(screen.getByText(/58.0%/)).toBeTruthy()
  })

  it('mette nei preferiti un progetto recente e lo ricorda', async () => {
    renderDashboard()
    await screen.findByText('Progetti recenti')
    const star = await screen.findByRole('button', { name: 'Aggiungi Ala A320 ai preferiti' })
    fireEvent.click(star)
    expect(await screen.findByRole('button', { name: 'Rimuovi Ala A320 dai preferiti' })).toBeTruthy()
    await waitFor(() => expect(JSON.parse(localStorage.getItem('ofw.favoriteProjects') ?? '[]')).toEqual(['c1']))
  })

  it('cambia vista, filtra per stato e azzera i filtri', async () => {
    renderDashboard('/?solver=simpleFoam')
    await screen.findByText('Progetti recenti')

    fireEvent.click(screen.getByRole('button', { name: 'Vista a elenco' }))
    expect(localStorage.getItem('ofw.viewMode')).toBe('list')
    fireEvent.click(screen.getByRole('button', { name: 'Vista a griglia' }))
    expect(localStorage.getItem('ofw.viewMode')).toBe('grid')

    fireEvent.change(screen.getByLabelText('Stato'), { target: { value: 'ready' } })
    await waitFor(() => expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ solver: 'simpleFoam', status: 'ready' }),
      expect.anything(),
    ))

    fireEvent.click(screen.getByRole('button', { name: 'Azzera filtri' }))
    await waitFor(() => expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ solver: '', status: '' }),
      expect.anything(),
    ))

    // il filtro solver cambia la query string
    fireEvent.change(screen.getByLabelText('Solver'), { target: { value: 'simpleFoam' } })
    await waitFor(() => expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ solver: 'simpleFoam' }),
      expect.anything(),
    ))
  })

  it('cerca con debounce e naviga tra le pagine', async () => {
    list.mockResolvedValue({ items: [project], total: 30, page: 1, size: 24 })
    renderDashboard()
    await screen.findByText('Progetti recenti')

    fireEvent.change(screen.getByPlaceholderText('Cerca progetti...'), { target: { value: 'ala' } })
    await waitFor(() => expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'ala' }),
      expect.anything(),
    ), { timeout: 2000 })

    const next = await screen.findByRole('button', { name: 'Successiva' })
    fireEvent.click(next)
    await waitFor(() => expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2 }),
      expect.anything(),
    ))
    fireEvent.click(await screen.findByRole('button', { name: 'Precedente' }))
    await waitFor(() => expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1 }),
      expect.anything(),
    ))
  })

  it('non lancia una richiesta a ogni tasto della ricerca', async () => {
    renderDashboard()
    await screen.findByText('Progetti recenti')
    list.mockClear()

    const input = screen.getByPlaceholderText('Cerca progetti...')
    fireEvent.change(input, { target: { value: 'a' } })
    fireEvent.change(input, { target: { value: 'al' } })
    fireEvent.change(input, { target: { value: 'ala' } })

    await waitFor(() => expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'ala' }),
      expect.anything(),
    ), { timeout: 2000 })
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('mostra l\'errore di caricamento e riprova', async () => {
    list.mockRejectedValueOnce(new Error('boom'))
    renderDashboard('/?status=ready')
    expect(await screen.findByText('Impossibile caricare i progetti')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Riprova' }))
    expect((await screen.findAllByText('Ala A320')).length).toBeGreaterThan(0)
  })

  it('senza progetti con filtro attivo mostra lo stato vuoto dei filtri', async () => {
    list.mockResolvedValue({ items: [], total: 0, page: 1, size: 6 })
    renderDashboard('/?q=zzz')
    expect(await screen.findByText('Nessun progetto')).toBeTruthy()
    expect(screen.getByText('Nessun progetto corrisponde ai filtri. Prova ad azzerarli.')).toBeTruthy()
  })

  it('apre la palette comandi, il nuovo progetto e i link delle azioni rapide', async () => {
    const { container } = renderDashboard()
    await screen.findByText('Progetti recenti')

    fireEvent.click(screen.getByRole('button', { name: /Cerca comandi/ }))
    expect(useUIStore.getState().commandPaletteOpen).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Nuovo Progetto' }))
    expect(useUIStore.getState().createProjectOpen).toBe(true)
    expect(container.querySelector('a[href="/projects/c1/geometry"]')).toBeTruthy()
  })

  it('mostra stato sistema e risorse anche con valori mancanti', async () => {
    getMock.mockImplementation(async (url: string) => {
      if (url === '/meta/resources') {
        return {
          timestamp: '2026-12-19T10:00:00Z',
          cpu: {
            total_percent: 95, physical_cpus: 1, core_count: 2,
            cores: [{ id: 0, package: 0, percent: null }],
            packages: [{ id: 0, percent: null, core_count: 2, cores: [{ id: 0, package: 0, percent: 95 }], temperature_c: null, power_w: null }],
            temperature_c: null, power_w: null,
          },
          memory: { total_mb: null, used_mb: null, percent: null, swap_total_mb: 1024, swap_used_mb: 256 },
          gpus: [],
        } as never
      }
      return { status: 'ok', redis: false, worker: false } as never
    })
    renderDashboard()
    expect(await screen.findByText('95.0%')).toBeTruthy()
    expect(await screen.findByText('Nessuna GPU rilevata')).toBeTruthy()
    expect(screen.getAllByText('—').length).toBeGreaterThan(0)
    expect(screen.getByText('Assente')).toBeTruthy()
    expect(screen.getByText('Fermo')).toBeTruthy()
    expect(screen.queryByText('Package 0')).toBeNull()
  })

  it('mostra i messaggi di stato non disponibile se le API falliscono', async () => {
    getMock.mockRejectedValue(new Error('down'))
    renderDashboard()
    expect(await screen.findByText('Risorse non disponibili', undefined, { timeout: 4000 })).toBeTruthy()
    expect(await screen.findByText('Stato non disponibile', undefined, { timeout: 4000 })).toBeTruthy()
  })
})
