import React from 'react'
import { useQuery } from '@tanstack/react-query'
import { Moon, Sun, Server, Database, KeyRound, Loader2, RefreshCw } from 'lucide-react'
import { get, formatApiError } from '@/api/client'
import { Button } from '@/components/ui/Button'
import { useUIStore } from '@/stores/uiStore'
import { pollWhileVisible } from '@/lib/polling'

interface Health {
  status: string
  app: string
  version: string
  redis: boolean
  auth_required: boolean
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
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['health'],
    queryFn: () => get<Health>('/health'),
    // si ferma a scheda nascosta e riprende quando torna visibile
    refetchInterval: pollWhileVisible(30000),
    // un solo retry: con i 3 di default la pagina resta su «Lettura dello
    // stato…» per secondi quando il server e' spento, senza dire nulla.
    retry: 1,
  })

  return (
    <div className="p-8 max-w-2xl">
      <h1 className="text-3xl font-bold">Impostazioni</h1>
      <p className="text-muted-foreground mt-1">Aspetto dell'interfaccia e stato del server.</p>

      <section className="mt-8 rounded-lg border p-4">
        <h2 className="font-semibold">Tema</h2>
        <p className="text-sm text-muted-foreground mt-1">
          La scelta viene salvata in questo browser e applicata al prossimo avvio.
        </p>
        <div className="flex gap-2 mt-4">
          <Button
            variant={theme === 'light' ? 'default' : 'outline'}
            className="gap-2"
            onClick={() => setTheme('light')}
          >
            <Sun className="w-4 h-4" />
            Chiaro
          </Button>
          <Button
            variant={theme === 'dark' ? 'default' : 'outline'}
            className="gap-2"
            onClick={() => setTheme('dark')}
          >
            <Moon className="w-4 h-4" />
            Scuro
          </Button>
        </div>
      </section>

      <section className="mt-6 rounded-lg border p-4">
        <h2 className="font-semibold">Sistema</h2>
        {isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground mt-3">
            <Loader2 className="w-4 h-4 animate-spin" /> Lettura dello stato…
          </p>
        ) : data ? (
          <div className="mt-2">
            <Row icon={<Server className="w-4 h-4" />} label="Applicazione" value={`${data.app} ${data.version}`} />
            <Row
              icon={<Database className="w-4 h-4" />}
              label="Redis"
              value={data.redis ? 'raggiungibile' : 'non raggiungibile'}
            />
            <Row
              icon={<KeyRound className="w-4 h-4" />}
              label="Autenticazione"
              value={data.auth_required ? 'API key richiesta' : 'nessuna API key'}
            />
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm text-destructive">Stato del server non disponibile.</p>
              {isError && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatApiError(error)} — controlla che il backend sia avviato.
                </p>
              )}
            </div>
            <Button variant="outline" size="sm" className="gap-2" onClick={() => refetch()}>
              <RefreshCw className="w-4 h-4" />
              Riprova
            </Button>
          </div>
        )}
      </section>
    </div>
  )
}
