import React, { useEffect } from 'react'
import { useAuthStore } from '@/stores/authStore'
import { LoginPage } from './LoginPage'

/**
 * Decide cosa mostrare all'avvio: app, login, o il controllo in corso.
 *
 * La sessione sta in un cookie HttpOnly, quindi il frontend non puo' sapere
 * da solo se e' valida: una GET /api/auth/session all'avvio e' l'unico modo
 * onesto. Finche' non risponde non si mostra ne' l'app (dati che
 * fallirebbero tutti con 401) ne' il login (un lampo per chi era gia'
 * dentro).
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { status, required, check } = useAuthStore()

  useEffect(() => {
    void check()
  }, [check])

  if (status === 'checking') {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-muted-foreground">
        Verifica della sessione…
      </div>
    )
  }

  if (required && status !== 'authenticated') {
    return <LoginPage />
  }

  return <>{children}</>
}
