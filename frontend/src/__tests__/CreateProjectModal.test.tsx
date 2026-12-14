// @vitest-environment jsdom
import React from 'react'
import { MemoryRouter } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/api/projects', () => ({ projectsApi: { create: vi.fn() } }))

import { projectsApi } from '@/api/projects'
import { CreateProjectModal } from '@/features/projects/CreateProjectModal'
import { ToastProvider } from '@/hooks/useToast'

const create = vi.mocked(projectsApi.create)

function renderModal(onOpenChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return {
    onOpenChange,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ToastProvider>
            <CreateProjectModal open onOpenChange={onOpenChange} />
          </ToastProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  }
}

const created = {
  id: 'p9',
  name: 'Auto',
  solver: 'simpleFoam',
  status: 'draft' as const,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  tags: [],
}

describe('CreateProjectModal', () => {
  beforeEach(() => {
    create.mockReset()
    create.mockResolvedValue(created)
  })
  afterEach(cleanup)

  it('non si chiude senza un nome', () => {
    const { container } = renderModal()

    const submit = screen.getByText('Crea Progetto').closest('button') as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    fireEvent.change(container.querySelector('input')!, { target: { value: 'Auto' } })
    expect(submit.disabled).toBe(false)
  })

  it('crea il progetto con il solver del template scelto', async () => {
    const { container, onOpenChange } = renderModal()

    fireEvent.change(container.querySelector('input')!, { target: { value: 'Auto' } })
    fireEvent.change(container.querySelector('textarea')!, { target: { value: 'aero' } })
    fireEvent.click(screen.getByText('Scambio Termico'))
    fireEvent.submit(container.querySelector('form')!)

    await waitFor(() =>
      expect(create.mock.calls[0]?.[0]).toEqual({
        name: 'Auto',
        description: 'aero',
        solver: 'buoyantSimpleFoam',
        template: 'heat_transfer',
      }),
    )
    expect(await screen.findByText('Progetto creato')).toBeTruthy()
    expect(screen.getByText('Auto è stato creato con successo.')).toBeTruthy()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('usa simpleFoam quando il template non è tra quelli noti', async () => {
    const { container } = renderModal()

    fireEvent.change(container.querySelector('input')!, { target: { value: 'Caso' } })
    fireEvent.click(screen.getByText('Aerodinamica Esterna'))
    fireEvent.submit(container.querySelector('form')!)

    await waitFor(() =>
      expect(create.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ solver: 'simpleFoam', template: 'external_aero' })),
    )
  })

  it('mostra l\'errore e chiude con Annulla', async () => {
    create.mockRejectedValue(new Error('nome già usato'))
    const { container, onOpenChange } = renderModal()

    fireEvent.change(container.querySelector('input')!, { target: { value: 'Auto' } })
    fireEvent.submit(container.querySelector('form')!)

    expect(await screen.findByText('nome già usato')).toBeTruthy()

    fireEvent.click(screen.getByText('Annulla'))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
