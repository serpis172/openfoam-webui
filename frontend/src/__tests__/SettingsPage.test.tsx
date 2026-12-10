// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const get = vi.fn()
vi.mock('@/api/client', () => ({ get: (...args: unknown[]) => get(...args), apiClient: {} }))

import { SettingsPage } from '@/features/settings/SettingsPage'

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SettingsPage />
    </QueryClientProvider>,
  )
}

describe('SettingsPage', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.classList.remove('dark')
    get.mockResolvedValue({
      status: 'ok',
      app: 'OpenFOAM Web UI',
      version: '5.1.0',
      redis: true,
      auth_required: true,
    })
  })

  afterEach(cleanup)

  it('mostra versione, Redis e autenticazione', async () => {
    renderPage()

    await waitFor(() => expect(screen.getByText('OpenFOAM Web UI 5.1.0')).toBeTruthy())
    expect(screen.getByText('raggiungibile')).toBeTruthy()
    expect(screen.getByText('API key richiesta')).toBeTruthy()
  })

  it('cambia il tema e salva la preferenza', async () => {
    renderPage()

    fireEvent.click(screen.getByText('Scuro'))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(localStorage.getItem('openfoam-theme')).toBe('dark')

    fireEvent.click(screen.getByText('Chiaro'))
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(localStorage.getItem('openfoam-theme')).toBe('light')
  })

  it('mostra un errore quando lo stato non arriva', async () => {
    get.mockRejectedValue(new Error('rete assente'))
    renderPage()

    await waitFor(() =>
      expect(screen.getByText('Stato del server non disponibile.')).toBeTruthy(),
    )
  })
})
