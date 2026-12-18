import { create } from 'zustand'
import { authApi } from '@/api/auth'
import { ApiError, formatApiError } from '@/api/client'

type AuthStatus = 'checking' | 'authenticated' | 'anonymous' | 'offline'

interface AuthState {
  status: AuthStatus
  username: string | null
  role: 'admin' | 'user' | null
  /** Il server richiede una sessione per usare le API. */
  required: boolean
  sessionStore: string | null
  error: string | null
  busy: boolean

  check: () => Promise<void>
  login: (username: string, password: string) => Promise<boolean>
  logout: () => Promise<void>
}

export const useAuthStore = create<AuthState>((set) => ({
  status: 'checking',
  username: null,
  role: null,
  required: false,
  sessionStore: null,
  error: null,
  busy: false,

  check: async () => {
    set({ status: 'checking', error: null })
    try {
      const session = await authApi.session()
      set({
        status: session.authenticated ? 'authenticated' : 'anonymous',
        username: session.username,
        role: session.authenticated ? (session.role ?? 'user') : null,
        required: session.required,
        error: null,
      })

      // Se il server non richiede login non serve sapere altro.
      if (!session.authenticated) {
        try {
          const mode = await authApi.mode()
          // Modalità aperta: chi usa la UI ha i permessi di amministratore
          // (serve anche a creare i primi account dalla pagina Impostazioni).
          set({
            required: mode.required,
            sessionStore: mode.store,
            role: mode.required ? null : 'admin',
          })
        } catch {
          // /auth/mode e' pubblico: se fallisce siamo offline, non e' un
          // motivo per bloccare l'app con un errore di login.
        }
      }
    } catch (error) {
      // Sessione non verificabile (rete/502): NON aprire l'app e non
      // mostrare il login come se fosse un 401. AuthGate offre Riprova.
      if (error instanceof ApiError && error.status === 401) {
        set({ status: 'anonymous', required: true, error: null })
      } else {
        set({ status: 'offline', error: formatApiError(error) })
      }
    }
  },

  login: async (username, password) => {
    set({ busy: true, error: null })
    try {
      const session = await authApi.login(username, password)
      set({
        status: 'authenticated',
        username: session.username,
        role: session.role ?? 'user',
        required: true,
        busy: false,
      })
      return true
    } catch (error) {
      const message = error instanceof ApiError ? error.message : 'Accesso non riuscito'
      set({ busy: false, error: message })
      return false
    }
  },

  logout: async () => {
    try {
      await authApi.logout()
    } finally {
      set({ status: 'anonymous', username: null, role: null })
    }
  },
}))

// Una 401 da qualsiasi endpoint significa sessione scaduta o revocata: la UI
// deve tornare alla pagina di login invece di mostrare errori sparsi. Il
// client axios non importa lo store (eviterebbe il ciclo di import), emette
// un evento che ascoltiamo qui.
if (typeof window !== 'undefined') {
  window.addEventListener('auth:unauthorized', () => {
    const state = useAuthStore.getState()
    if (state.status === 'authenticated') {
      useAuthStore.setState({ status: 'anonymous', username: null, role: null })
    }
  })
}
