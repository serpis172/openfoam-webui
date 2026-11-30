import React, { Suspense, lazy } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { LogConsole } from '@/components/panels/LogConsole'
import { runsApi } from '@/api/runs'
import { useCaseStream } from '@/hooks/useCaseStream'

// ECharts pesa ~1 MB: entra nel bundle solo quando il pannello dei residui
// viene mostrato, non al caricamento della dashboard.
const ResidualsChart = lazy(() =>
  import('@/components/charts/ResidualsChart').then((module) => ({
    default: module.ResidualsChart,
  })),
)

interface RunMonitoringProps {
  projectId: string
}

export function RunMonitoring({ projectId }: RunMonitoringProps) {
  // Log e residui arrivano dal WebSocket; le query HTTP restano come
  // fallback finche' il socket non e' connesso (primo secondo, o se il
  // browser/proxy blocca i WebSocket). Quando il live e' attivo il polling
  // si spegne: sono le due fonti a sovrapporsi, non una rete di sicurezza.
  const live = useCaseStream(projectId || undefined)

  const { data: residuals } = useQuery({
    queryKey: ['residuals', projectId],
    queryFn: () => runsApi.residuals(projectId),
    enabled: !!projectId,
    refetchInterval: live.connected ? false : 2000,
  })

  const { data: logs } = useQuery({
    queryKey: ['logs', projectId],
    queryFn: () => runsApi.logs(projectId),
    enabled: !!projectId,
    refetchInterval: live.connected ? false : 3000,
  })

  const liveLogs = live.logs.length > 0
    ? live.logs.map(log => ({ name: log.name, size: log.size, tail: log.tail }))
    : logs?.logs || []
  const liveResiduals = Object.keys(live.residuals).length > 0
    ? live.residuals
    : residuals?.residuals || {}

  return (
    // Due colonne solo quando c'e' spazio vera per i log: a 1024px la
    // colonna del grafico lasciava al log ~350px, dove le righe di OpenFOAM
    // (indentate di 4-8 spazi) andavano a capo ogni 3 parole.
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Residui
            <span
              className={`text-[10px] font-normal px-1.5 py-0.5 rounded ${live.connected ? 'bg-emerald-500/15 text-emerald-600' : 'bg-muted text-muted-foreground'}`}
              title={live.connected ? 'Aggiornamento in tempo reale via WebSocket' : 'Polling HTTP (WebSocket non connesso)'}
            >
              {live.connected ? 'live' : 'polling'}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Suspense
            fallback={
              <div className="h-64 flex items-center justify-center text-sm text-muted-foreground">
                Caricamento grafico…
              </div>
            }
          >
            <ResidualsChart residuals={liveResiduals} />
          </Suspense>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Logs</CardTitle>
        </CardHeader>
        <CardContent>
          <LogConsole logs={liveLogs} />
        </CardContent>
      </Card>
    </div>
  )
}