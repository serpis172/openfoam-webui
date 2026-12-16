import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { CompareChart, type CompareSeries } from '@/components/charts/CompareChart'
import { runsApi, type ComparedRun } from '@/api/runs'
import { formatApiError } from '@/api/client'
import { useI18n } from '@/i18n'

const COLORS = ['#f97316', '#38bdf8', '#a78bfa', '#34d399', '#f472b6', '#facc15', '#fb7185', '#60a5fa']

function residualSeries(a: ComparedRun, b: ComparedRun): CompareSeries[] {
  const fields = Array.from(
    new Set([...Object.keys(a.residuals), ...Object.keys(b.residuals)]),
  ).sort()
  const out: CompareSeries[] = []
  fields.forEach((field, i) => {
    const color = COLORS[i % COLORS.length]
    const seriesA = a.residuals[field] ?? []
    const seriesB = b.residuals[field] ?? []
    if (seriesA.length > 0) {
      out.push({
        name: `${field} A`,
        color,
        data: seriesA.map((v, idx) => [idx + 1, v]),
      })
    }
    if (seriesB.length > 0) {
      out.push({
        name: `${field} B`,
        color,
        dashed: true,
        data: seriesB.map((v, idx) => [idx + 1, v]),
      })
    }
  })
  return out
}

function forceSeries(a: ComparedRun, b: ComparedRun): CompareSeries[] {
  const magnitude = (rows: ComparedRun['forces']) =>
    rows.map((r) => [r.time, Math.hypot(r.fx, r.fy, r.fz)] as [number, number])
  const out: CompareSeries[] = []
  if (a.forces.length > 0) out.push({ name: 'Forza A', color: '#f97316', data: magnitude(a.forces) })
  if (b.forces.length > 0) {
    out.push({ name: 'Forza B', color: '#38bdf8', dashed: true, data: magnitude(b.forces) })
  }
  return out
}

/** Confronto tra due run dello stesso caso: residui (scala log) e modulo
 * delle forze sovrapposti. I dati vengono dagli archivi per run salvati dal
 * worker in postProcessing/runs/<job_id>.json. */
export function RunCompare({ caseId }: { caseId: string }) {
  const { t } = useI18n()
  const runsQ = useQuery({
    queryKey: ['runs', caseId],
    queryFn: () => runsApi.list(caseId),
    retry: false,
    enabled: !!caseId,
  })
  const runs = useMemo(() => runsQ.data ?? [], [runsQ.data])
  const [runA, setRunA] = useState('')
  const [runB, setRunB] = useState('')

  useEffect(() => {
    if (runs.length === 0) return
    // runs e' ordinato dal piu' recente: A = piu' vecchia, B = piu' recente
    setRunA((prev) => prev || (runs.length > 1 ? runs[runs.length - 1].id : ''))
    setRunB((prev) => prev || runs[0].id)
  }, [runs])

  const compareQ = useQuery({
    queryKey: ['compare', caseId, runA, runB],
    queryFn: () => runsApi.compare(caseId, runA, runB),
    retry: false,
    enabled: !!caseId && !!runA && !!runB && runA !== runB,
  })

  const residuals = compareQ.data ? residualSeries(compareQ.data.run_a, compareQ.data.run_b) : []
  const forces = compareQ.data ? forceSeries(compareQ.data.run_a, compareQ.data.run_b) : []

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Confronta run')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">
          {t('Sovrappone residui e forze di due run archiviate: linea continua = run A, tratteggiata = run B.')}
        </p>
        {runs.length < 2 ? (
          <p className="text-sm text-muted-foreground">
            {runsQ.isError
              ? formatApiError(runsQ.error)
              : t('Servono almeno due run concluse per il confronto.')}
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="text-sm">
              {t('Run A')}
              <select
                aria-label={t('Run A')}
                value={runA}
                onChange={(e) => setRunA(e.target.value)}
                className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background"
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id.slice(0, 8)} · {r.startedAt ?? r.status}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              {t('Run B')}
              <select
                aria-label={t('Run B')}
                value={runB}
                onChange={(e) => setRunB(e.target.value)}
                className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background"
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id.slice(0, 8)} · {r.startedAt ?? r.status}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {runA && runB && runA === runB && (
          <p className="text-sm text-amber-800">{t('Scegli due run diverse.')}</p>
        )}
        {compareQ.isError && (
          <p className="text-sm text-bad-strong">{formatApiError(compareQ.error)}</p>
        )}
        {compareQ.isLoading && <p className="text-sm text-muted-foreground">{t('Confronto in corso...')}</p>}
        {compareQ.data && (
          <div className="space-y-4">
            <div>
              <h4 className="text-sm font-medium mb-1">{t('Residui')}</h4>
              <CompareChart series={residuals} logY xName={t('iterazione')} />
            </div>
            <div>
              <h4 className="text-sm font-medium mb-1">{t('Forze (modulo)')}</h4>
              <CompareChart series={forces} xName={t('tempo')} />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
