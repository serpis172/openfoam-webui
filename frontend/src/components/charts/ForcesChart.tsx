import React from 'react'
import ReactEChartsCore from 'echarts-for-react/lib/core'
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { EChartsOption } from 'echarts'
import type { ForceSeriesPoint } from '@/api/runs'
import { useI18n } from '@/i18n'

echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

const SERIES: { key: 'cd' | 'cl' | 'cm'; label: string; color: string }[] = [
  { key: 'cd', label: 'Cd (resistenza)', color: '#f97316' },
  { key: 'cl', label: 'Cl (portanza)', color: '#38bdf8' },
  { key: 'cm', label: 'Cm (momento)', color: '#a78bfa' },
]

/** Cd/Cl/Cm nel tempo. Ogni punto e' [tempo, coefficiente]: cosi' l'asse
 * orizzontale resta il tempo vero anche con passi disuguali. */
export function ForcesChart({ series }: { series: ForceSeriesPoint[] }) {
  const { t } = useI18n()
  const available = SERIES.filter((s) => series.some((p) => p[s.key] !== null)).map((s) => ({ ...s, name: t(s.label) }))

  if (series.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-sm text-muted-foreground">
        {t('Nessuna serie di forze: serve una run con la funzione')} <span className="font-mono mx-1">forces</span> {t('completata.')}
      </div>
    )
  }

  if (available.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-sm text-muted-foreground">
        {t('Coefficienti non calcolabili: controlla velocità e area di riferimento.')}
      </div>
    )
  }

  const option: EChartsOption = {
    tooltip: { trigger: 'axis', axisPointer: { type: 'cross' } },
    legend: { data: available.map((s) => s.name), textStyle: { color: '#9ca3af' } },
    grid: { left: '3%', right: '4%', bottom: '3%', containLabel: true },
    xAxis: {
      type: 'value',
      name: t('tempo'),
      nameTextStyle: { color: '#9ca3af' },
      axisLine: { lineStyle: { color: '#374151' } },
      axisLabel: { color: '#9ca3af' },
      splitLine: { lineStyle: { color: '#1f2937' } },
    },
    yAxis: {
      type: 'value',
      scale: true,
      axisLine: { lineStyle: { color: '#374151' } },
      axisLabel: { color: '#9ca3af' },
      splitLine: { lineStyle: { color: '#1f2937' } },
    },
    series: available.map((s) => ({
      name: s.name,
      type: 'line' as const,
      showSymbol: false,
      smooth: true,
      lineStyle: { width: 1.8, color: s.color },
      itemStyle: { color: s.color },
      data: series
        .filter((p) => p[s.key] !== null)
        .map((p) => [p.time, p[s.key] as number]),
    })),
  }

  return (
    <div className="h-56">
      <ReactEChartsCore echarts={echarts} option={option} style={{ height: '100%', width: '100%' }} />
    </div>
  )
}
