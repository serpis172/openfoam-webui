import { useEffect, useState } from 'react'
import { Loader } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { formatDuration } from '@/lib/utils'
import { fallbackProgress, progressMessageKey } from '@/lib/jobProgress'
import { useI18n } from '@/i18n'

interface JobProgressCardProps {
  title: string
  kind: 'mesh' | 'run' | string
  /** Stato Celery (PENDING/STARTED/...) o stato mappato della run. */
  status: string
  step?: string | null
  startedAt?: string | null
  /** Percentuale indicativa dal backend, se disponibile. */
  progress?: number | null
  /** Coda reale del log dello step corrente, mostrata in diretta. */
  logTail?: string[] | null
  /** false = worker Celery non attivo mentre il job e' in coda. */
  workerOnline?: boolean | null
  className?: string
}

const TERMINAL = new Set(['completed', 'success', 'failed', 'failure', 'cancelled', 'revoked'])

export function JobProgressCard({
  title, kind, status, step, startedAt, progress, logTail, workerOnline, className,
}: JobProgressCardProps) {
  const { t } = useI18n()
  const [now, setNow] = useState(() => Date.now())
  const active = !TERMINAL.has((status || '').toLowerCase())

  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])

  const startMs = startedAt ? Date.parse(startedAt) : NaN
  const elapsed = Number.isFinite(startMs) ? Math.max(0, (now - startMs) / 1000) : null
  const estimate = typeof progress === 'number' ? progress : fallbackProgress(kind, status, step, elapsed)
  const percent = Math.max(0, Math.min(100, Math.round(estimate)))
  const remaining = active && percent > 0 && percent < 100 && elapsed != null
    ? elapsed * (100 - percent) / percent
    : null

  const messageKey = progressMessageKey(kind, status, step)
  const message = t(messageKey, { step: step ?? '' })
  const stepLabel = step && step !== '-' ? step : null

  return (
    <Card className={className} data-testid="job-progress">
      <CardContent className="p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            {active && <Loader className="w-4 h-4 animate-spin text-primary" />}
            <span>{title}</span>
          </div>
          <span
            className="font-mono text-sm font-semibold tabular-nums"
            aria-label={t('Avanzamento')}
          >
            {percent}%
          </span>
        </div>
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={`${title} ${t('Avanzamento')}`}
        >
          <div
            className="h-full rounded-full bg-primary transition-all duration-500"
            style={{ width: `${percent}%` }}
          />
        </div>
        <p className="text-xs text-muted-foreground" aria-live="polite">{message}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {elapsed != null && (
            <span>{t('Tempo trascorso: {time}', { time: formatDuration(elapsed) })}</span>
          )}
          <span>
            {remaining != null
              ? t('Tempo rimasto (stima): ~{time}', { time: formatDuration(remaining) })
              : active ? t('Tempo rimasto: calcolo…') : null}
          </span>
          {stepLabel && <span className="font-mono">{t('Fase: {step}', { step: stepLabel })}</span>}
        </div>
        {active && workerOnline === false && (
          <p role="alert" className="rounded-md bg-bad/15 p-2 text-xs text-bad-strong">
            {t('Worker non attivo: il job resta in coda. Avvia la WebUI con ./scripts/webui.sh start o controlla il container worker.')}
          </p>
        )}
        {active && logTail && logTail.length > 0 && (
          <div className="space-y-1">
            <p className="text-[11px] text-muted-foreground">{t('Log in diretta')}</p>
            <pre
              data-testid="job-log-tail"
              className="max-h-32 overflow-y-auto rounded-md bg-viewport p-2 font-mono text-[11px] text-ok whitespace-pre-wrap break-all"
            >
              {logTail.slice(-12).join('\n')}
            </pre>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
