// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const list = vi.fn()
vi.mock('@/api/projects', () => ({ projectsApi: { list: (...a: unknown[]) => list(...a) } }))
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

function renderDashboard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/']}>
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
})
