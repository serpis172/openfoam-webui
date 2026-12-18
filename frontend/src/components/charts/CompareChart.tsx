import React from 'react'
import ReactEChartsCore from 'echarts-for-react/lib/core'
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { EChartsOption } from 'echarts'
import { useI18n } from '@/i18n'

echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

export interface CompareSeries {
  name: string
  data: [number, number][]
  color?: string
  dashed?: boolean
}

/** Grafico di confronto: piu' serie sovrapposte, con stile tratteggiato
 * per distinguere la run B dalla run A. */
export function CompareChart({
  series,
  logY = false,
  xName = 'tempo',
}: {
  series: CompareSeries[]
  logY?: boolean
  xName?: string
}) {
  const { t } = useI18n()
  const xLabel = xName === 'tempo' ? t('tempo') : xName
  if (series.length === 0) {
    return (
      <div className="h-48 flex items-center justify-center text-sm text-muted-foreground">
        {t('Nessun dato da confrontare')}
      </div>
    )
  }

  const option: EChartsOption = {
    tooltip: { trigger: 'axis', axisPointer: { type: 'cross' } },
    legend: { data: series.map((s) => s.name), textStyle: { color: '#9ca3af' } },
    grid: { left: '3%', right: '4%', bottom: '3%', containLabel: true },
    xAxis: {
      type: 'value',
      name: xLabel,
      nameTextStyle: { color: '#9ca3af' },
      axisLine: { lineStyle: { color: '#374151' } },
      axisLabel: { color: '#9ca3af' },
      splitLine: { lineStyle: { color: '#1f2937' } },
    },
    yAxis: {
      type: logY ? 'log' : 'value',
      scale: !logY,
      axisLine: { lineStyle: { color: '#374151' } },
      axisLabel: { color: '#9ca3af' },
      splitLine: { lineStyle: { color: '#1f2937' } },
    },
    series: series.map((s) => ({
      name: s.name,
      type: 'line' as const,
      showSymbol: false,
      smooth: true,
      lineStyle: {
        width: 1.8,
        color: s.color,
        type: s.dashed ? 'dashed' : 'solid',
      },
      itemStyle: { color: s.color },
      data: s.data,
    })),
  }

  return (
    <div className="h-56">
      <ReactEChartsCore echarts={echarts} option={option} style={{ height: '100%', width: '100%' }} />
    </div>
  )
}
