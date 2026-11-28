import React, { Suspense, lazy } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { LogConsole } from '@/components/panels/LogConsole'
import { runsApi } from '@/api/runs'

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
  const { data: residuals } = useQuery({
    queryKey: ['residuals', projectId],
    queryFn: () => runsApi.residuals(projectId),
    enabled: !!projectId,
    refetchInterval: 2000,
  })

  const { data: logs } = useQuery({
    queryKey: ['logs', projectId],
    queryFn: () => runsApi.logs(projectId),
    enabled: !!projectId,
    refetchInterval: 3000,
  })

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Residui</CardTitle>
        </CardHeader>
        <CardContent>
          <Suspense
            fallback={
              <div className="h-64 flex items-center justify-center text-sm text-muted-foreground">
                Caricamento grafico…
              </div>
            }
          >
            <ResidualsChart residuals={residuals?.residuals || {}} />
          </Suspense>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Logs</CardTitle>
        </CardHeader>
        <CardContent>
          <LogConsole logs={logs?.logs || []} />
        </CardContent>
      </Card>
    </div>
  )
}