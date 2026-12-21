// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const get = vi.fn()
const post = vi.fn()
vi.mock('@/api/client', () => ({
  get: (...args: unknown[]) => get(...args),
  post: (...args: unknown[]) => post(...args),
  apiClient: {},
  formatApiError: (e: unknown) => (e as Error).message,
}))

import { SettingsPage } from '@/features/settings/SettingsPage'

function renderPage() {
  // il componente usa retry:1: senza ritardo il test resta veloce
  const client = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 0 } } })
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
    expect(screen.getByText('Sessione o chiave richiesta')).toBeTruthy()
  })

  it('mostra Redis assente e accesso aperto', async () => {
    get.mockResolvedValue({
      status: 'ok', app: 'OpenFOAM Web UI', version: '5.1.0', redis: false, auth_required: false,
    })
    renderPage()

    expect(await screen.findByText('non raggiungibile')).toBeTruthy()
    expect(screen.getByText('Accesso aperto')).toBeTruthy()
  })

  it('cambia lingua tra italiano e inglese', async () => {
    renderPage()
    await screen.findByText('OpenFOAM Web UI 5.1.0')

    fireEvent.click(screen.getByText('English'))
    expect(screen.getByText('Settings')).toBeTruthy()

    fireEvent.click(screen.getByText('Italian'))
    expect(screen.getByText('Impostazioni')).toBeTruthy()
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
    { timeout: 3000 })
  })

  it('permette di riprovare dopo un errore', async () => {
    get.mockRejectedValue(new Error('rete assente'))
    renderPage()
    await waitFor(
      () => expect(screen.getByText('Stato del server non disponibile.')).toBeTruthy(),
      { timeout: 3000 },
    )

    // il server torna disponibile: Riprova ricarica i dati
    get.mockResolvedValue({
      status: 'ok', app: 'OpenFOAM Web UI', version: '5.1.0', redis: true, auth_required: true,
    })
    fireEvent.click(screen.getByText('Riprova'))

    expect(await screen.findByText('OpenFOAM Web UI 5.1.0')).toBeTruthy()
    expect(screen.queryByText('Stato del server non disponibile.')).toBeNull()
  })

  it('riavvia la WebUI e arresta solo dopo conferma', async () => {
    post.mockResolvedValue({ status: 'restarting', services: ['worker', 'redis', 'api'] })
    renderPage()
    await screen.findByText('OpenFOAM Web UI 5.1.0')

    fireEvent.click(screen.getByText('Riavvia WebUI'))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/system/restart'))
    expect(await screen.findByText(/Riavvio della WebUI in corso/)).toBeTruthy()

    post.mockResolvedValueOnce({ status: 'stopping', services: ['worker', 'redis', 'api'] })
    fireEvent.click(screen.getByText('Arresta WebUI'))
    expect(screen.getByText('Arrestare la WebUI?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Arresta' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/system/stop'))
    expect(await screen.findByText(/Arresto della WebUI in corso/)).toBeTruthy()
  })

  it('mostra l\'errore se il controllo servizi non è disponibile', async () => {
    post.mockRejectedValue(new Error('Controllo servizi non disponibile'))
    renderPage()
    await screen.findByText('OpenFOAM Web UI 5.1.0')
    fireEvent.click(screen.getByText('Riavvia WebUI'))
    expect(await screen.findByRole('alert')).toBeTruthy()
  })
})
