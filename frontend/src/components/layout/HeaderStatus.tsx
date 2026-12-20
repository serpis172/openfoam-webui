import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Cpu, Loader, MemoryStick, Monitor, Square } from 'lucide-react'
import { get } from '@/api/client'
import { projectsApi } from '@/api/projects'
import { runsApi } from '@/api/runs'
import { pollWhileVisible } from '@/lib/polling'
import { useI18n } from '@/i18n'
import type { ActiveRun, CasesSummary, SystemResources } from '@/types/project'

/** Icone compatte CPU / RAM / GPU nell'header, aggiornate ogni 5 secondi. */
export function HeaderResources() {
  const { t } = useI18n()
  const { data } = useQuery({
    queryKey: ['resources'],
    queryFn: () => get<SystemResources>('/meta/resources'),
    refetchInterval: pollWhileVisible(5000),
    retry: 1,
  })

  if (!data?.cpu || !data.memory) return null

  const pct = (value?: number | null) => (value == null ? '—' : `${value.toFixed(1)}%`)
  const temp = (value?: number | null) => (value == null ? null : `${value.toFixed(1)}°C`)
  const gb = (mb?: number | null) => (mb == null ? '—' : `${(mb / 1024).toFixed(1)} GB`)

  const cpu = data.cpu
  const memory = data.memory
  const gpu = data.gpus?.[0]
  const cpuTemp = temp(cpu.temperature_c)
  const ramUsed = gb(memory.used_mb)
  const ramTotal = gb(memory.total_mb)

  const cpuLabel = cpuTemp
    ? t('CPU: {percent} · {temp}', { percent: pct(cpu.total_percent), temp: cpuTemp })
    : t('CPU: {percent}', { percent: pct(cpu.total_percent) })
  const ramLabel = memory.used_mb != null && memory.total_mb != null
    ? t('RAM: {percent} · {used} / {total}', {
        percent: pct(memory.percent), used: ramUsed, total: ramTotal,
      })
    : t('RAM: {percent}', { percent: pct(memory.percent) })
  const gpuTemp = gpu ? temp(gpu.temperature_c) : null
  const gpuLabel = gpu
    ? (gpuTemp
      ? t('GPU: {percent} · {temp}', { percent: pct(gpu.utilization_percent), temp: gpuTemp })
      : t('GPU: {percent}', { percent: pct(gpu.utilization_percent) }))
    : null

  return (
    <div
      className="hidden xl:flex items-center gap-3 rounded-md border bg-background/60 px-2 py-1 text-xs text-muted-foreground"
      role="group"
      aria-label={t('Monitoraggio risorse')}
    >
      <span className="inline-flex items-center gap-1 tabular-nums" title={cpuLabel} aria-label={cpuLabel}>
        <Cpu className="w-3.5 h-3.5" />
        <span className="font-medium">CPU</span>
        <span>{pct(cpu.total_percent)}</span>
        {cpuTemp && <span className="text-[11px]">{cpuTemp}</span>}
      </span>
      <span className="inline-flex items-center gap-1 tabular-nums" title={ramLabel} aria-label={ramLabel}>
        <MemoryStick className="w-3.5 h-3.5" />
        <span className="font-medium">RAM</span>
        <span>{pct(memory.percent)}</span>
        <span className="text-[11px]">{ramUsed} / {ramTotal}</span>
      </span>
      {gpu && gpuLabel && (
        <span className="inline-flex items-center gap-1 tabular-nums" title={gpuLabel} aria-label={gpuLabel}>
          <Monitor className="w-3.5 h-3.5" />
          <span className="font-medium">GPU</span>
          <span>{pct(gpu.utilization_percent)}</span>
          {gpuTemp && <span className="text-[11px]">{gpuTemp}</span>}
        </span>
      )}
    </div>
  )
}

/** Job in esecuzione di tutti i progetti visibili, con pulsante di stop. */
export function HeaderRunningJobs() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  const { data } = useQuery({
    queryKey: ['casesSummary'],
    queryFn: () => projectsApi.summary(),
    refetchInterval: pollWhileVisible((q) => {
      const summary = q.state.data as CasesSummary | undefined
      return summary?.running?.length ? 4000 : 15000
    }),
    retry: 1,
  })

  const running: ActiveRun[] = data?.running ?? []
  if (running.length === 0) return null

  const stopJob = async (job: ActiveRun) => {
    setCancellingId(job.run_id)
    try {
      await runsApi.cancel(job.run_id)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['casesSummary'] }),
        queryClient.invalidateQueries({ queryKey: ['runs', job.case_id] }),
        queryClient.invalidateQueries({ queryKey: ['project', job.case_id] }),
      ])
    } catch {
      // il job resta visibile: il prossimo polling riprova a mostrarne lo stato
    } finally {
      setCancellingId(null)
    }
  }

  return (
    <div
      className="hidden lg:flex max-w-[26rem] items-center gap-2 overflow-x-auto rounded-md border bg-background/60 px-1.5 py-1"
      role="region"
      aria-label={t('Job in esecuzione')}
      title={t('Job in esecuzione')}
    >
      <Loader className="w-3.5 h-3.5 shrink-0 animate-spin text-primary" />
      {running.map((job) => (
        <div key={job.run_id} className="flex min-w-0 shrink-0 items-center gap-1">
          <Link
            to={`/projects/${job.case_id}/runs`}
            className="max-w-28 truncate text-xs hover:underline"
            title={`${job.case_name}${job.step ? ` · ${job.step}` : ''}`}
          >
            {job.case_name}
          </Link>
          <button
            type="button"
            onClick={() => void stopJob(job)}
            disabled={cancellingId === job.run_id}
            title={t('Ferma job')}
            aria-label={t('Ferma job: {name}', { name: job.case_name })}
            className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-destructive/15 hover:text-destructive disabled:opacity-50"
          >
            {cancellingId === job.run_id
              ? <Loader className="w-3 h-3 animate-spin" />
              : <Square className="w-3 h-3" />}
          </button>
        </div>
      ))}
    </div>
  )
}
