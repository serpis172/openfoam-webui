import React, { useEffect } from 'react'
import { CloudOff, RefreshCw } from 'lucide-react'
import { useAuthStore } from '@/stores/authStore'
import { Button } from '@/components/ui/Button'
import { useI18n } from '@/i18n'
import { LoginPage } from './LoginPage'

/**
 * Decide cosa mostrare all'avvio: app, login, controllo in corso o offline.
 * Se /auth/session non risponde (rete/502) l'app NON si apre: si mostra un
 * messaggio con Riprova, perche' i dati fallirebbero tutti con 401.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { status, required, check, error } = useAuthStore()
  const { t } = useI18n()

  useEffect(() => {
    void check()
  }, [check])

  if (status === 'checking') {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-muted-foreground">
        {t('Verifica della sessione…')}
      </div>
    )
  }

  if (status === 'offline') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center">
        <CloudOff className="w-8 h-8 text-muted-foreground" />
        <h1 className="text-lg font-semibold">{t('Server non raggiungibile')}</h1>
        <p className="text-sm text-muted-foreground max-w-sm">
          {t('Non è stato possibile verificare la sessione. Controlla la connessione o riprova.')}
        </p>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <Button onClick={() => void check()} className="gap-2">
          <RefreshCw className="w-4 h-4" /> {t('Riprova')}
        </Button>
      </div>
    )
  }

  if (required && status !== 'authenticated') {
    return <LoginPage />
  }

  return <>{children}</>
}
