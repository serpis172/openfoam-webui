// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const list = vi.fn()
vi.mock('@/api/projects', () => ({ projectsApi: { list: (params?: unknown) => list(params) } }))
vi.mock('@/hooks/useAuthedUrl', () => ({ useAuthedObjectUrl: () => null }))
vi.mock('@/features/projects/CreateProjectModal', () => ({ CreateProjectModal: () => null }))

import { Dashboard } from '@/features/projects/Dashboard'
import { ToastProvider } from '@/hooks/useToast'

const project = {
  id: 'p1',
  name: 'Caso uno',
  description: 'flusso esterno',
  solver: 'simpleFoam',
  status: 'draft',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  tags: [],
}

function renderDashboard(path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <ToastProvider>
          <Dashboard />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Dashboard', () => {
  beforeEach(() => {
    list.mockResolvedValue({ items: [project], total: 1, page: 1, size: 20 })
  })

  afterEach(cleanup)

  it('elenca i progetti', async () => {
    renderDashboard()
    expect(await screen.findByText('Caso uno')).toBeTruthy()
  })

  it('filtra per stato e solver attraverso la query string', async () => {
    renderDashboard()
    await screen.findByText('Caso uno')

    fireEvent.click(screen.getByLabelText('Mostra i filtri'))
    fireEvent.change(screen.getByLabelText('Stato'), { target: { value: 'ready' } })
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ q: '', solver: '', status: 'ready', page: 1, size: 24 }))

    fireEvent.change(screen.getByLabelText('Solver'), { target: { value: 'pimpleFoam' } })
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith({ q: '', solver: 'pimpleFoam', status: 'ready', page: 1, size: 24 }),
    )

    fireEvent.click(screen.getByText('Azzera filtri'))
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ q: '', solver: '', status: '', page: 1, size: 24 }))
  })

  it('spiega quando i filtri non trovano nulla', async () => {
    list.mockResolvedValue({ items: [], total: 0, page: 1, size: 20 })
    renderDashboard()

    expect(
      await screen.findByText('Crea il tuo primo progetto di simulazione CFD per iniziare.'),
    ).toBeTruthy()
  })

  it('distingue l errore di rete dal caso senza progetti', async () => {
    list.mockRejectedValue(new Error('rete assente'))
    renderDashboard()

    expect(await screen.findByText('Impossibile caricare i progetti')).toBeTruthy()
    expect(screen.getByText('rete assente')).toBeTruthy()
    // non deve sembrare che i progetti siano spariti
    expect(screen.queryByText('Nessun progetto')).toBeNull()
  })

  it('ricarica i progetti dal pulsante Riprova', async () => {
    list.mockRejectedValueOnce(new Error('502'))
    renderDashboard()

    fireEvent.click(await screen.findByText('Riprova'))
    expect(await screen.findByText('Caso uno')).toBeTruthy()
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('apre la creazione e cambia la vista tra griglia ed elenco', async () => {
    renderDashboard()
    await screen.findByText('Caso uno')

    fireEvent.click(screen.getByText('Nuovo Progetto'))
    fireEvent.click(screen.getByLabelText('Vista a elenco'))
    expect(screen.getByLabelText('Vista a elenco').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByLabelText('Vista a griglia'))
    expect(screen.getByLabelText('Vista a griglia').getAttribute('aria-pressed')).toBe('true')
  })

  it('cerca per nome e azzera la ricerca', async () => {
    renderDashboard()
    await screen.findByText('Caso uno')

    const search = screen.getByPlaceholderText('Cerca progetti...')
    fireEvent.change(search, { target: { value: 'uno' } })
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ q: 'uno', solver: '', status: '', page: 1, size: 24 }))
    fireEvent.change(search, { target: { value: '' } })
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ q: '', solver: '', status: '', page: 1, size: 24 }))
  })

  it('pagina i progetti con Successiva e Precedente', async () => {
    list.mockResolvedValue({ items: [project], total: 30, page: 1, size: 24 })
    renderDashboard()
    await screen.findByText('Caso uno')

    expect(screen.getByText('1 / 2')).toBeTruthy()
    fireEvent.click(screen.getByText('Successiva'))
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })))
    expect(await screen.findByText('2 / 2')).toBeTruthy()
    fireEvent.click(screen.getByText('Precedente'))
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 })))
  })

  it('legge la pagina dalla query string e ignora i valori non numerici', async () => {
    list.mockResolvedValue({ items: [project], total: 30, page: 2, size: 24 })
    renderDashboard('/?page=2')
    await waitFor(() => expect(list).toHaveBeenCalledWith(expect.objectContaining({ page: 2 })))

    cleanup()
    renderDashboard('/?page=abc')
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 })))
  })

  it('spiega i filtri senza risultati e apre la creazione dallo stato vuoto', async () => {
    renderDashboard()
    await screen.findByText('Caso uno')

    fireEvent.click(screen.getByLabelText('Mostra i filtri'))
    list.mockResolvedValue({ items: [], total: 0, page: 1, size: 24 })
    fireEvent.change(screen.getByLabelText('Stato'), { target: { value: 'ready' } })

    expect(await screen.findByText('Nessun progetto corrisponde ai filtri. Prova ad azzerarli.')).toBeTruthy()
    fireEvent.click(screen.getByText('Crea Progetto'))
  })

  it('persiste la vista griglia/elenco in localStorage (E4)', async () => {
    localStorage.removeItem('ofw.viewMode')
    const first = renderDashboard()
    await screen.findByText('Caso uno')
    fireEvent.click(screen.getByLabelText('Vista a elenco'))
    expect(localStorage.getItem('ofw.viewMode')).toBe('list')
    first.unmount()

    renderDashboard()
    await screen.findByText('Caso uno')
    expect(screen.getByLabelText('Vista a elenco').getAttribute('aria-pressed')).toBe('true')
  })

  it('fa una sola richiesta di ricerca dopo tasti ravvicinati (debounce)', async () => {
    renderDashboard()
    await screen.findByText('Caso uno')
    list.mockClear()
    const search = screen.getByPlaceholderText('Cerca progetti...')
    fireEvent.change(search, { target: { value: 'c' } })
    fireEvent.change(search, { target: { value: 'ca' } })
    fireEvent.change(search, { target: { value: 'cas' } })
    await waitFor(() => expect(list.mock.calls.some((c) => (c[0] as { q?: string })?.q === 'cas')).toBe(true))
    const searches = list.mock.calls.filter((c) => (c[0] as { q?: string })?.q)
    expect(searches).toHaveLength(1)
  })
})
