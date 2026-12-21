import React from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Play, RefreshCw, Loader } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { JobProgressCard } from '@/components/ui/JobProgressCard'
import { RunsTable } from '@/components/tables/RunsTable'
import { RunMonitoring } from './RunMonitoring'
import { RunSettingsCard } from './RunSettingsCard'
import { FunctionObjectsCard } from './FunctionObjectsCard'
import { ForcesCard } from './ForcesCard'
import { runsApi } from '@/api/runs'
import type { Run } from '@/types/run'
import { projectsApi } from '@/api/projects'
import { formatApiError } from '@/api/client'
import { useProjectStore } from '@/stores/projectStore'
import { useWizardStore } from '@/stores/wizardStore'
import { useToast } from '@/hooks/useToast'
import { buildCaseConfig, ConfigMappingError } from '@/lib/configMapping'
import { pollWhileVisible } from '@/lib/polling'
import { useI18n } from '@/i18n'

export function RunsPage() {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { t } = useI18n()
  const { currentProject } = useProjectStore()
  const { meshSettings, physicsConfig, boundaryConditions, geometryFileName, runSettings, functionObjects } = useWizardStore()

  // ponytail: prima leggeva runsApi.logs() (file di log, {name, tail})
  // e lo passava a RunsTable che si aspetta Run[] ({id, status, ...}) -
  // crash garantito al primo log scritto (run.id.slice su undefined).
  const { data: runs, refetch } = useQuery({
    queryKey: ['runs', currentProject?.id],
    queryFn: () => runsApi.list(currentProject!.id),
    enabled: !!currentProject,
    refetchInterval: pollWhileVisible(q => {
      const list = q.state.data as Run[] | undefined
      const stillRunning = list?.some(r => !['completed', 'failed', 'cancelled'].includes(r.status))
      return stillRunning ? 3000 : 8000
    }),
  })

  // La pagina Simulazione mostra solo le run complete: i job "solo mesh"
  // vivono nella fase Mesh e non devono comparire come simulazioni.
  const runJobs = (runs ?? []).filter((run) => (run.kind ?? 'run') === 'run')
  const activeRun = runJobs.find((run) =>
    ['queued', 'preparing', 'meshing', 'running', 'postprocessing'].includes(run.status),
  )

  const startRunMutation = useMutation({
    mutationFn: async () => {
      if (!currentProject) throw new Error(t('Nessun progetto selezionato'))

      // stesso motivo del meshing: la config accumulata nel wizard va
      // salvata prima di lanciare, altrimenti il worker potrebbe
      // leggere una config vecchia se l'utente non e' mai passato dallo
      // step Mesh in questa sessione.
      const config = buildCaseConfig({
        physics: physicsConfig,
        mesh: meshSettings,
        boundaries: boundaryConditions,
        stlFileName: geometryFileName ?? undefined,
        run: runSettings,
        functionObjects,
      })
      await projectsApi.updateConfig(currentProject.id, config)

      return runsApi.start(currentProject.id, meshSettings.processors)
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['runs', currentProject?.id] })
      toast({
        title: t('Simulazione avviata'),
        description: `Job ID: ${data.job_id}`,
      })
    },
    onError: (err: unknown) => {
      const message = err instanceof ConfigMappingError
        ? err.message
        : formatApiError(err)
      toast({ title: t('Impossibile avviare la simulazione'), description: message, variant: 'destructive' })
    },
  })

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{t('Simulazione')}</h2>
          <p className="text-sm text-muted-foreground">{t('Imposta i parametri di esecuzione e monitora il solver.')}</p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button variant="outline" size="icon" onClick={() => refetch()} title={t('Aggiorna')}><RefreshCw className="w-4 h-4" /></Button>
          <Button onClick={() => startRunMutation.mutate()} disabled={startRunMutation.isPending || !currentProject} className="gap-2">
            {startRunMutation.isPending ? <Loader className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            {t('Avvia')}
          </Button>
        </div>
      </div>

      {activeRun && (
        <JobProgressCard
          title={t('Simulazione in corso')}
          kind="run"
          status={activeRun.status}
          step={activeRun.currentStep && activeRun.currentStep !== '-' ? activeRun.currentStep : null}
          startedAt={activeRun.startedAt}
          progress={activeRun.progress}
        />
      )}

      <RunSettingsCard />
      <FunctionObjectsCard />
      <ForcesCard projectId={currentProject?.id || ''} />
      <RunsTable
        runs={runJobs}
        onCancelled={() => queryClient.invalidateQueries({ queryKey: ['runs', currentProject?.id] })}
        onDeleted={() => queryClient.invalidateQueries({ queryKey: ['runs', currentProject?.id] })}
      />
      <RunMonitoring projectId={currentProject?.id || ''} />
    </div>
  )
}
