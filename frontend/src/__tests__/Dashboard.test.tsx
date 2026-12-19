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

function renderDashboard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/']}>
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
    getMock.mockResolvedValue({
      status: 'ok', redis: true, worker: true, queue: 0,
      disk: { free_mb: 1000, total_mb: 2000, used_percent: 42 },
    } as never)
  })

  afterEach(cleanup)

  it('con progetti mostra recenti, run in corso, azioni, stato sistema e percorso rapido', async () => {
    const { container } = renderDashboard()

    expect(await screen.findByText('Progetti recenti')).toBeTruthy()
    expect(await screen.findByText('Run in corso')).toBeTruthy()
    expect(screen.getByText('Azioni rapide')).toBeTruthy()
    expect(screen.getByText('Stato del sistema')).toBeTruthy()
    expect(screen.getByText('Percorso rapido')).toBeTruthy()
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

  it('mette nei preferiti un progetto recente e lo ricorda', async () => {
    renderDashboard()
    await screen.findByText('Progetti recenti')
    const star = await screen.findByRole('button', { name: 'Aggiungi Ala A320 ai preferiti' })
    fireEvent.click(star)
    expect(await screen.findByRole('button', { name: 'Rimuovi Ala A320 dai preferiti' })).toBeTruthy()
    await waitFor(() => expect(JSON.parse(localStorage.getItem('ofw.favoriteProjects') ?? '[]')).toEqual(['c1']))
  })
})
