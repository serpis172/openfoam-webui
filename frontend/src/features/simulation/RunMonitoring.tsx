import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Radio, WifiOff } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { ResidualsChart } from '@/components/charts/ResidualsChart'
import { LogConsole } from '@/components/panels/LogConsole'
import { runsApi } from '@/api/runs'
import { useCaseEvents } from '@/hooks/useCaseEvents'

interface RunMonitoringProps {
  projectId: string
}

/** Monitoraggio live: WebSocket (nessun polling) quando connessa; se cade
 * o il server non la espone, ripiega sul polling REST a bassa frequenza. */
export function RunMonitoring({ projectId }: RunMonitoringProps) {
  const queryClient = useQueryClient()
  const events = useCaseEvents(projectId)

  const { data: residuals } = useQuery({
    queryKey: ['residuals', projectId],
    queryFn: () => runsApi.residuals(projectId),
    enabled: !!projectId && !events.connected,
    refetchInterval: 3000,
  })
  const { data: logs } = useQuery({
    queryKey: ['logs', projectId],
    queryFn: () => runsApi.logs(projectId),
    enabled: !!projectId && !events.connected,
    refetchInterval: 4000,
  })

  // a fine job la tabella delle run si aggiorna subito, senza attendere il suo polling
  useEffect(() => {
    if (events.lastEvent) queryClient.invalidateQueries({ queryKey: ['runs', projectId] })
  }, [events.lastEvent, projectId, queryClient])

  const liveResiduals = events.connected ? events.residuals : residuals?.residuals ?? {}
  const logFiles = events.connected
    ? [{ name: events.step ? `log.${events.step}` : 'log', size: 0, tail: events.lines }]
    : logs?.logs ?? []

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {events.connected ? (
          <><Radio className="w-3.5 h-3.5 text-ok-strong" /> Live (WebSocket){events.step ? ` · step: ${events.step}` : ''}</>
        ) : (
          <><WifiOff className="w-3.5 h-3.5" /> Aggiornamento periodico (WebSocket non connessa)</>
        )}
      </div>
      {events.error && (
        <div role="status" className="flex items-center gap-2 text-xs text-destructive">
          <WifiOff className="w-3.5 h-3.5" /> {events.error}
        </div>
      )}
      <Card>
        <CardHeader><CardTitle>Residui iniziali</CardTitle></CardHeader>
        <CardContent><ResidualsChart residuals={liveResiduals} /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Log</CardTitle></CardHeader>
        <CardContent><LogConsole logs={logFiles} /></CardContent>
      </Card>
    </div>
  )
}
