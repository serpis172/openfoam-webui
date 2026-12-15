// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

const clone = vi.fn()
const remove = vi.fn()
vi.mock('@/api/projects', () => ({
  projectsApi: {
    clone: (...args: unknown[]) => clone(...args),
    delete: (...args: unknown[]) => remove(...args),
  },
}))
vi.mock('@/hooks/useAuthedUrl', () => ({
  useAuthedObjectUrl: (path: string | null) => (path ? 'blob:thumbnail' : null),
}))

import { ProjectCard } from '@/features/projects/ProjectCard'
import { ToastProvider } from '@/hooks/useToast'
import type { Project } from '@/types/project'

const project: Project = {
  id: 'p1',
  name: 'Ala A320',
  description: 'flusso esterno',
  solver: 'simpleFoam',
  status: 'ready',
  createdAt: '2026-01-02T10:00:00Z',
  updatedAt: '2026-01-02T10:00:00Z',
  tags: [],
  hasThumbnail: false,
}

function renderCard(p: Project = project, viewMode: 'grid' | 'list' = 'grid') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ToastProvider>
          <ProjectCard project={p} viewMode={viewMode} />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const menu = () => fireEvent.click(screen.getByLabelText('Azioni progetto'))

describe('ProjectCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clone.mockResolvedValue({ ...project, id: 'p2' })
    remove.mockResolvedValue({ status: 'ok' })
  })

  afterEach(cleanup)

  it('in griglia mostra nome, descrizione, stato e link al progetto', () => {
    const { container } = renderCard()
    expect(screen.getByText('Ala A320')).toBeTruthy()
    expect(screen.getByText('flusso esterno')).toBeTruthy()
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/projects/p1')
    // senza miniatura: icona al posto dell'immagine
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('usa il solver quando la descrizione manca', () => {
    renderCard({ ...project, description: undefined }, 'list')
    expect(screen.getByText('simpleFoam')).toBeTruthy()
  })

  it('in lista mostra anche la data di creazione', () => {
    const { container } = renderCard(project, 'list')
    expect(container.textContent).toContain('2026')
  })

  it('mostra la miniatura quando il progetto ce l ha', () => {
    renderCard({ ...project, hasThumbnail: true })
    const img = screen.getByRole('img') as HTMLImageElement
    expect(img.src).toBe('blob:thumbnail')
    expect(img.alt).toContain('Ala A320')
  })

  it('duplica il progetto e avvisa', async () => {
    renderCard()
    menu()
    fireEvent.click(screen.getByText('Duplica'))

    await waitFor(() => expect(clone).toHaveBeenCalledWith('p1', 'Ala A320 (copia)'))
    expect(await screen.findByText('Progetto duplicato')).toBeTruthy()
  })

  it('segnala la duplicazione non riuscita', async () => {
    clone.mockRejectedValue(new Error('nome gia usato'))
    renderCard()
    menu()
    fireEvent.click(screen.getByText('Duplica'))

    expect(await screen.findByText('Duplicazione non riuscita')).toBeTruthy()
    expect(screen.getByText('nome gia usato')).toBeTruthy()
  })

  it('chiede conferma nel dialogo prima di eliminare', async () => {
    renderCard()
    menu()
    fireEvent.click(screen.getByText('Elimina'))

    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(screen.getByText('Eliminare «Ala A320»?')).toBeTruthy()
    expect(remove).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('Elimina progetto'))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('p1'))
    expect(await screen.findByText('Progetto eliminato')).toBeTruthy()
  })

  it('non elimina se la conferma viene annullata', () => {
    renderCard()
    menu()
    fireEvent.click(screen.getByText('Elimina'))
    fireEvent.click(screen.getByText('Annulla'))

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(remove).not.toHaveBeenCalled()
  })

  it('segnala l eliminazione non riuscita', async () => {
    remove.mockRejectedValue(new Error('caso in uso'))
    renderCard()
    menu()
    fireEvent.click(screen.getByText('Elimina'))
    fireEvent.click(screen.getByText('Elimina progetto'))

    expect(await screen.findByText('Eliminazione non riuscita')).toBeTruthy()
    expect(screen.getByText('caso in uso')).toBeTruthy()
  })

  it('chiude il menu quando il mouse esce', () => {
    renderCard()
    menu()
    expect(screen.getByRole('menu')).toBeTruthy()

    fireEvent.mouseLeave(screen.getByRole('menu'))
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
