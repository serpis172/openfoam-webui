import React from 'react'
import { useQuery } from '@tanstack/react-query'
import { Moon, Sun, Server, Database, KeyRound, Loader2, RefreshCw } from 'lucide-react'
import { get, formatApiError } from '@/api/client'
import { authApi } from '@/api/auth'
import { Button } from '@/components/ui/Button'
import { useUIStore } from '@/stores/uiStore'
import { pollWhileVisible } from '@/lib/polling'
import { useI18n } from '@/i18n'
import { UsersCard } from './UsersCard'

interface Health {
  status: string
  app: string
  version: string
  redis: boolean
  auth_required: boolean
  worker?: boolean
  queue?: number | null
  disk?: { free_mb: number; total_mb: number; used_percent: number } | null
}

function Row({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between py-2 border-b last:border-0">
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        {icon}
        {label}
      </span>
      <span className="text-sm font-medium">{value}</span>
    </div>
  )
}

export function SettingsPage() {
  const { theme, setTheme } = useUIStore()
  const { language, t, setLanguage } = useI18n()
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['health'],
    queryFn: () => get<Health>('/health'),
    // si ferma a scheda nascosta e riprende quando torna visibile
    refetchInterval: pollWhileVisible(30000),
    // un solo retry: con i 3 di default la pagina resta su «Lettura dello
    // stato…» per secondi quando il server e' spento, senza dire nulla.
    retry: 1,
  })
  const sessionQ = useQuery({ queryKey: ['authSession'], queryFn: () => authApi.session(), retry: 1 })
  const modeQ = useQuery({ queryKey: ['authMode'], queryFn: () => authApi.mode(), retry: 1 })
  const formatExpiry = (ts?: number | null) => {
    if (!ts) return '—'
    try { return new Date(ts * 1000).toLocaleString() } catch { return '—' }
  }

  return (
    <div className="p-8 max-w-2xl">
      <h1 className="text-3xl font-bold">{t('Impostazioni')}</h1>
      <p className="text-muted-foreground mt-1">{t('Aspetto dell\'interfaccia e stato del server.')}</p>

      <section className="mt-8 rounded-lg border p-4">
        <h2 className="font-semibold">{t('Tema')}</h2>
        <p className="text-sm text-muted-foreground mt-1">
          {t('La scelta viene salvata in questo browser e applicata al prossimo avvio.')}
        </p>
        <div className="flex gap-2 mt-4">
          <Button
            variant={theme === 'light' ? 'default' : 'outline'}
            className="gap-2"
            onClick={() => setTheme('light')}
          >
            <Sun className="w-4 h-4" />
            {t('Chiaro')}
          </Button>
          <Button
            variant={theme === 'dark' ? 'default' : 'outline'}
            className="gap-2"
            onClick={() => setTheme('dark')}
          >
            <Moon className="w-4 h-4" />
            {t('Scuro')}
          </Button>
        </div>
      </section>

      <section className="mt-6 rounded-lg border p-4">
        <h2 className="font-semibold">{t('Lingua')}</h2>
        <p className="text-sm text-muted-foreground mt-1">
          {t('La scelta viene salvata in questo browser.')}
        </p>
        <div className="flex gap-2 mt-4">
          <Button
            variant={language === 'it' ? 'default' : 'outline'}
            onClick={() => setLanguage('it')}
          >
            {t('Italiano')}
          </Button>
          <Button
            variant={language === 'en' ? 'default' : 'outline'}
            onClick={() => setLanguage('en')}
          >
            {t('English')}
          </Button>
        </div>
      </section>

      <section className="mt-6 rounded-lg border p-4">
        <h2 className="font-semibold">{t('Sistema')}</h2>
        {isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground mt-3">
            <Loader2 className="w-4 h-4 animate-spin" /> {t('Lettura dello stato…')}
          </p>
        ) : data ? (
          <div className="mt-2">
            <Row icon={<Server className="w-4 h-4" />} label={t('Applicazione')} value={`${data.app} ${data.version}`} />
            <Row
              icon={<Database className="w-4 h-4" />}
              label="Redis"
              value={data.redis ? t('raggiungibile') : t('non raggiungibile')}
            />
            <Row
              icon={<KeyRound className="w-4 h-4" />}
              label={t('Autenticazione')}
              value={data.auth_required ? t('Sessione o chiave richiesta') : t('Accesso aperto')}
            />
            <Row
              icon={<Server className="w-4 h-4" />}
              label={t('Store sessioni')}
              value={modeQ.data?.store ?? '—'}
            />
            <Row
              icon={<KeyRound className="w-4 h-4" />}
              label={t('Ruolo della sessione')}
              value={sessionQ.data?.authenticated ? (sessionQ.data.role ?? 'user') : t('Nessuna sessione')}
            />
            <Row
              icon={<KeyRound className="w-4 h-4" />}
              label={t('Scadenza sessione')}
              value={formatExpiry(sessionQ.data?.expires_at)}
            />
            {data.worker !== undefined && (
              <Row
                icon={<Server className="w-4 h-4" />}
                label={t('Worker')}
                value={data.worker ? t('attivo') : t('non attivo')}
              />
            )}
            {data.queue !== undefined && (
              <Row
                icon={<Server className="w-4 h-4" />}
                label={t('Coda job')}
                value={data.queue === null ? '—' : String(data.queue)}
              />
            )}
            {data.disk && (
              <Row
                icon={<Database className="w-4 h-4" />}
                label={t('Disco')}
                value={`${data.disk.used_percent}% · ${data.disk.free_mb} MB ${t('liberi')}`}
              />
            )}
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm text-destructive">{t('Stato del server non disponibile.')}</p>
              {isError && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('{msg} — controlla che il backend sia avviato.', { msg: formatApiError(error) })}
                </p>
              )}
            </div>
            <Button variant="outline" size="sm" className="gap-2" onClick={() => refetch()}>
              <RefreshCw className="w-4 h-4" />
              {t('Riprova')}
            </Button>
          </div>
        )}
      </section>

      <div className="mt-6">
        <UsersCard />
      </div>
    </div>
  )
}
