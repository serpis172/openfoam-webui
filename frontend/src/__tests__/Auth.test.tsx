// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const auth = {
  status: 'checking' as 'checking' | 'anonymous' | 'authenticated',
  required: true,
  busy: false,
  error: null as string | null,
  sessionStore: 'cookie' as string | null,
  check: vi.fn(),
  login: vi.fn(),
}

vi.mock('@/stores/authStore', () => ({ useAuthStore: () => auth }))

import { AuthGate } from '@/features/auth/AuthGate'
import { LoginPage } from '@/features/auth/LoginPage'

describe('LoginPage', () => {
  beforeEach(() => {
    auth.status = 'anonymous'
    auth.busy = false
    auth.error = null
    auth.sessionStore = 'cookie'
    auth.login.mockReset()
    auth.login.mockResolvedValue(true)
  })

  afterEach(cleanup)

  it('mette il focus sulla password e disabilita l\'invio senza password', () => {
    render(<LoginPage />)

    expect(document.activeElement?.id).toBe('login-password')
    const submit = screen.getByRole('button', { name: 'Accedi' }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    expect(screen.getByText(/Sessione: cookie\./)).toBeTruthy()
  })

  it('chiama login con utente e password', async () => {
    render(<LoginPage />)

    fireEvent.change(screen.getByLabelText('Utente'), { target: { value: 'admin' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'segreta' } })
    fireEvent.click(screen.getByRole('button', { name: 'Accedi' }))

    await waitFor(() => expect(auth.login).toHaveBeenCalledWith('admin', 'segreta'))
  })

  it('mostra l\'attesa e l\'errore del login', () => {
    auth.busy = true
    const { rerender } = render(<LoginPage />)
    expect(screen.getByText('Accesso…')).toBeTruthy()

    auth.busy = false
    auth.error = 'Credenziali non valide'
    auth.sessionStore = null
    rerender(<LoginPage />)
    expect(screen.getByText('Credenziali non valide')).toBeTruthy()
    expect(screen.queryByText(/Sessione:/)).toBeNull()
  })
})

describe('AuthGate', () => {
  beforeEach(() => {
    auth.check.mockReset()
    auth.required = true
    auth.status = 'checking'
  })

  afterEach(cleanup)

  it('verifica la sessione al montaggio', () => {
    render(<AuthGate><p>app</p></AuthGate>)

    expect(auth.check).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Verifica della sessione…')).toBeTruthy()
    expect(screen.queryByText('app')).toBeNull()
  })

  it('mostra il login quando la sessione serve e manca', () => {
    const { rerender } = render(<AuthGate><p>app</p></AuthGate>)

    auth.status = 'anonymous'
    rerender(<AuthGate><p>app</p></AuthGate>)

    expect(screen.getByText('OpenFOAM Web UI')).toBeTruthy()
    expect(screen.queryByText('app')).toBeNull()
  })

  it('mostra l\'app quando la sessione è valida o non serve', () => {
    const { rerender } = render(<AuthGate><p>app</p></AuthGate>)

    auth.status = 'authenticated'
    rerender(<AuthGate><p>app</p></AuthGate>)
    expect(screen.getByText('app')).toBeTruthy()

    auth.required = false
    auth.status = 'anonymous'
    rerender(<AuthGate><p>app</p></AuthGate>)
    expect(screen.getByText('app')).toBeTruthy()
  })
})
