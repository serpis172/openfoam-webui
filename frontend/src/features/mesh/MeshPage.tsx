import React, { useEffect, useState } from 'react'
import { MeshSettingsForm } from './MeshSettingsForm'
import { MeshQuality } from './MeshQuality'
import { Button } from '@/components/ui/Button'
import { JobProgressCard } from '@/components/ui/JobProgressCard'
import { Play, Loader } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useWizardStore } from '@/stores/wizardStore'
import { useProjectStore } from '@/stores/projectStore'
import { useToast } from '@/hooks/useToast'
import { projectsApi } from '@/api/projects'
import { meshApi } from '@/api/mesh'
import { formatApiError } from '@/api/client'
import { runsApi } from '@/api/runs'
import { buildCaseConfig, ConfigMappingError } from '@/lib/configMapping'
import { useI18n } from '@/i18n'
import { isTerminalJobStatus, mapJobState } from '@/lib/jobProgress'

export function MeshPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { meshSettings, setMeshSettings, physicsConfig, boundaryConditions, geometryFileName, runSettings, functionObjects } = useWizardStore()
  const { currentProject } = useProjectStore()
  const [meshJobId, setMeshJobId] = useState<string | null>(null)
  const [meshStartedAt, setMeshStartedAt] = useState<string | null>(null)

  const meshJobQuery = useQuery({
    queryKey: ['meshJob', meshJobId],
    queryFn: () => runsApi.status(meshJobId!),
    enabled: !!meshJobId,
    refetchInterval: q => {
      const data = q.state.data
      const status = data?.status ?? mapJobState(data?.state)
      return isTerminalJobStatus(status) ? false : 2000
    },
  })

  const meshReportQuery = useQuery({
    queryKey: ['meshReport', currentProject?.id],
    queryFn: () => meshApi.report(currentProject!.id),
    enabled: !!currentProject,
  })

  const generateMeshMutation = useMutation({
    onMutate: () => setMeshStartedAt(new Date().toISOString()),
    mutationFn: async () => {
      if (!currentProject) throw new Error(t('Nessun progetto selezionato'))

      // ponytail: salvo prima la config accumulata nel wizard, cosi' il
      // worker legge sempre lo stato piu' recente, non uno vecchio
      // rimasto sul backend da un salvataggio precedente.
      const config = buildCaseConfig({
        physics: physicsConfig,
        mesh: meshSettings,
        boundaries: boundaryConditions,
        stlFileName: geometryFileName ?? undefined,
        run: runSettings,
        functionObjects,
      })
      await projectsApi.updateConfig(currentProject.id, config)

      const res = await meshApi.generate(currentProject.id, meshSettings.processors)
      setMeshJobId(res.job_id)
      return res
    },
    onError: (err: unknown) => {
      const message = err instanceof ConfigMappingError
        ? err.message
        : formatApiError(err)
      toast({ title: t('Impossibile avviare il meshing'), description: message, variant: 'destructive' })
    },
  })

  // Il backend manda `status` già mappato; il fallback copre mock e risposte
  // senza il campo. RUNNING (stato custom del worker) e STARTED restano
  // attivi: prima il job sembrava sparito o "in coda" mentre lavorava.
  const meshJobStatus = meshJobId
    ? (meshJobQuery.data
      ? (meshJobQuery.data.status ?? mapJobState(meshJobQuery.data.state))
      : 'preparing')
    : generateMeshMutation.isPending
      ? 'preparing'
      : null

  useEffect(() => {
    if (meshJobStatus === 'completed' && meshJobId) {
      queryClient.invalidateQueries({ queryKey: ['meshReport', currentProject?.id] })
      toast({ title: t('Mesh generata'), description: t('La mesh è pronta, guarda il preview qui sotto.') })
    }
    if (meshJobStatus === 'failed' && meshJobId) {
      toast({
        title: t('Meshing fallito'),
        description: t('Controlla i log nella sezione Esecuzione per i dettagli.'),
        variant: 'destructive',
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meshJobStatus, meshJobId])

  const isGenerating = generateMeshMutation.isPending || (!!meshJobId && !!meshJobStatus && !isTerminalJobStatus(meshJobStatus))
  const progressStatus = meshJobStatus ?? 'preparing'
  const meshStep = typeof meshJobQuery.data?.info?.step === 'string' ? meshJobQuery.data.info.step : null

  const report = meshReportQuery.data

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{t('Mesh')}</h2>
          <p className="text-sm text-muted-foreground">{t('Configura e genera la mesh; il risultato compare nel viewport.')}</p>
        </div>
        <Button onClick={() => generateMeshMutation.mutate()} disabled={isGenerating || !currentProject} className="gap-2 shrink-0">
          {isGenerating ? <Loader className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          {isGenerating ? t('Generazione…') : t('Genera Mesh')}
        </Button>
      </div>

      {isGenerating && (
        <JobProgressCard
          title={t('Generazione mesh')}
          kind="mesh"
          status={progressStatus}
          step={meshStep}
          startedAt={meshStartedAt}
          progress={meshJobQuery.data?.progress ?? undefined}
        />
      )}

      {report?.valid === false && (
        <div role="alert" className="rounded-md bg-bad/15 text-bad-strong p-3 text-sm space-y-1">
          <p className="font-medium">{t('La mesh generata non è utilizzabile')}</p>
          <ul className="list-disc pl-4">{report.issues.map((i) => <li key={i}>{i}</li>)}</ul>
        </div>
      )}

      <MeshSettingsForm settings={meshSettings} onChange={setMeshSettings} />
      <MeshQuality report={report} isGenerating={isGenerating} />
    </div>
  )
}
