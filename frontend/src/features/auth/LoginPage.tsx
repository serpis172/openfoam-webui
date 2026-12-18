import React, { useEffect, useRef, useState } from 'react'
import { Box, Lock, Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { useAuthStore } from '@/stores/authStore'
import { useUIStore } from '@/stores/uiStore'
import { useI18n } from '@/i18n'

/**
 * Pagina di accesso: unica schermata raggiungibile senza sessione quando il
 * backend richiede autenticazione. Non e' una rotta a se' (niente
 * `/login`): l'AuthGate la sostituisce all'intera app, cosi' non esiste un
 * URL da cui vedere la dashboard da sloggati.
 */
export function LoginPage() {
  const { login, busy, error, sessionStore } = useAuthStore()
  const { language, setLanguage, t } = useI18n()
  const { theme, setTheme } = useUIStore()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const usernameRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    // Focus sul primo campo vuoto (username): chi arriva da sloggato parte da qui.
    usernameRef.current?.focus()
  }, [])

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-6 relative">
      <div className="absolute top-4 right-4 flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          title={theme === 'dark' ? t('Passa al tema chiaro') : t('Passa al tema scuro')}
          aria-label={theme === 'dark' ? t('Passa al tema chiaro') : t('Passa al tema scuro')}
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setLanguage(language === 'it' ? 'en' : 'it')}
          aria-label={`${t('Lingua dell\'interfaccia')}: ${language.toUpperCase()}`}
        >
          {language.toUpperCase()}
        </Button>
      </div>

      <div className="w-full max-w-sm rounded-xl border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-6">
          <Box className="w-6 h-6 text-primary" />
          <span className="font-semibold text-lg">OpenFOAM Web UI</span>
        </div>

        <h1 className="text-xl font-semibold mb-1">{t('Accedi')}</h1>
        <p className="text-sm text-muted-foreground mb-6">
          {t('La sessione resta valida anche dopo un reload della pagina, finché non scade o non esci.')}
        </p>

        <form
          className="space-y-4"
          onSubmit={async event => {
            event.preventDefault()
            await login(username, password)
          }}
        >
          <label className="block">
            <span className="block text-sm font-medium mb-1">{t('Utente')}</span>
            <input
              ref={usernameRef}
              id="login-username"
              type="text"
              autoComplete="username"
              placeholder="admin"
              className="w-full px-3 py-2 rounded-lg border bg-background text-sm"
              value={username}
              onChange={e => setUsername(e.target.value)}
            />
          </label>

          <label className="block">
            <span className="block text-sm font-medium mb-1">{t('Password')}</span>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              className="w-full px-3 py-2 rounded-lg border bg-background text-sm"
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </label>

          {error && (
            <p role="alert" aria-live="assertive" className="text-sm text-destructive flex items-start gap-2">
              <Lock className="w-4 h-4 mt-0.5 shrink-0" />
              {error}
            </p>
          )}

          <Button type="submit" className="w-full" disabled={busy || !password}>
            {busy ? t('Accesso…') : t('Accedi')}
          </Button>
        </form>

        <p className="text-[11px] text-muted-foreground mt-6">
          {t('Usa un account locale (gestito in Impostazioni) oppure AUTH_USERNAME e AUTH_PASSWORD del backend.')}{' '}
          {sessionStore && t('Sessione: {store}.', { store: sessionStore })}
        </p>
      </div>
    </div>
  )
}
