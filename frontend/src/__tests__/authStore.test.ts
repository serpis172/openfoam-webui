// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/auth', () => ({
  authApi: { session: vi.fn(), mode: vi.fn(), login: vi.fn(), logout: vi.fn() },
}))

import { authApi } from '@/api/auth'
import { ApiError } from '@/api/client'
import { useAuthStore } from '@/stores/authStore'

const session = vi.mocked(authApi.session)
const mode = vi.mocked(authApi.mode)
const login = vi.mocked(authApi.login)
const logout = vi.mocked(authApi.logout)

const initial = {
  status: 'checking' as const,
  username: null,
  required: false,
  sessionStore: null,
  error: null,
  busy: false,
}

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore.setState(initial)
})

describe('authStore.check', () => {
  it('riconosce una sessione gia aperta', async () => {
    session.mockResolvedValue({ authenticated: true, username: 'mario', required: true, expires_at: 1 })

    await useAuthStore.getState().check()

    expect(useAuthStore.getState()).toMatchObject({
      status: 'authenticated',
      username: 'mario',
      required: true,
    })
    // con una sessione valida non serve chiedere il modo al server
    expect(mode).not.toHaveBeenCalled()
  })

  it('senza sessione chiede se il login e obbligatorio', async () => {
    session.mockResolvedValue({ authenticated: false, username: null, required: true, expires_at: null })
    mode.mockResolvedValue({ required: true, username: null, session_ttl_hours: 8, store: 'redis' })

    await useAuthStore.getState().check()

    expect(useAuthStore.getState()).toMatchObject({
      status: 'anonymous',
      required: true,
      sessionStore: 'redis',
    })
  })

  it('segna offline se il server non risponde', async () => {
    session.mockRejectedValue(new Error('offline'))
    await useAuthStore.getState().check()
    expect(useAuthStore.getState()).toMatchObject({ status: 'offline', error: 'offline' })
  })

  it('non blocca l\'app se /auth/mode fallisce', async () => {
    session.mockResolvedValue({ authenticated: false, username: null, required: false, expires_at: null })
    mode.mockRejectedValue(new Error('500'))

    await useAuthStore.getState().check()

    expect(useAuthStore.getState()).toMatchObject({
      status: 'anonymous',
      sessionStore: null,
      error: null,
    })
  })
})

describe('authStore.login', () => {
  it('entra e salva il nome utente', async () => {
    login.mockResolvedValue({ authenticated: true, username: 'mario', expires_at: 9 })

    await expect(useAuthStore.getState().login('mario', 'pw')).resolves.toBe(true)

    expect(login).toHaveBeenCalledWith('mario', 'pw')
    expect(useAuthStore.getState()).toMatchObject({
      status: 'authenticated',
      username: 'mario',
      required: true,
      busy: false,
      error: null,
    })
  })

  it('mostra il messaggio del server quando le credenziali sono errate', async () => {
    login.mockRejectedValue(new ApiError('Credenziali non valide', 401))

    await expect(useAuthStore.getState().login('mario', 'x')).resolves.toBe(false)

    expect(useAuthStore.getState()).toMatchObject({
      status: 'checking',
      busy: false,
      error: 'Credenziali non valide',
    })
  })

  it('usa un messaggio generico per errori non API', async () => {
    login.mockRejectedValue(new Error('rete'))

    await useAuthStore.getState().login('mario', 'x')

    expect(useAuthStore.getState().error).toBe('Accesso non riuscito')
  })
})

describe('authStore.logout', () => {
  it('torna anonima anche se la chiamata fallisce', async () => {
    useAuthStore.setState({ status: 'authenticated', username: 'mario' })
    logout.mockRejectedValue(new Error('rete'))

    // il finally azzera lo stato locale, l'errore resta visibile al chiamante
    await expect(useAuthStore.getState().logout()).rejects.toThrow('rete')

    expect(useAuthStore.getState()).toMatchObject({ status: 'anonymous', username: null })
  })
})

describe('sessione scaduta', () => {
  it('un 401 riporta al login solo se eri autenticato', () => {
    useAuthStore.setState({ status: 'authenticated', username: 'mario' })
    window.dispatchEvent(new CustomEvent('auth:unauthorized'))
    expect(useAuthStore.getState().status).toBe('anonymous')

    useAuthStore.setState({ status: 'checking' })
    window.dispatchEvent(new CustomEvent('auth:unauthorized'))
    expect(useAuthStore.getState().status).toBe('checking')
  })
})
