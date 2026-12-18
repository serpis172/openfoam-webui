import React from 'react'
import ReactEChartsCore from 'echarts-for-react/lib/core'
import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import type { EChartsOption } from 'echarts'
import type { Residuals } from '@/types/run'
import { useI18n } from '@/i18n'

// Solo i moduli usati: il pacchetto completo pesa ~1 MB, questi ~350 kB.
echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

interface ResidualsChartProps {
  residuals: Residuals
}

export function ResidualsChart({ residuals }: ResidualsChartProps) {
  const { t } = useI18n()
  const fields = Object.keys(residuals).filter(
    (key) => residuals[key as keyof Residuals]?.length > 0
  )

  if (fields.length === 0) {
    return (
      <div className="h-64 flex items-center justify-center text-muted-foreground">
        {t('Nessun dato residui disponibile')}
      </div>
    )
  }

  const series = fields.map((field) => ({
    name: field,
    type: 'line' as const,
    data: residuals[field as keyof Residuals],
    lineStyle: { width: 1.5 },
    smooth: true,
    showSymbol: false,
  }))

  const option: EChartsOption = {
    tooltip: {
      trigger: 'axis',
      axisPointer: {
        type: 'cross',
      },
    },
    legend: {
      data: fields,
      textStyle: {
        color: '#9ca3af',
      },
    },
    grid: {
      left: '3%',
      right: '4%',
      bottom: '3%',
      containLabel: true,
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      axisLine: {
        lineStyle: {
          color: '#374151',
        },
      },
      axisLabel: {
        color: '#9ca3af',
      },
    },
    yAxis: {
      type: 'log',
      axisLine: {
        lineStyle: {
          color: '#374151',
        },
      },
      axisLabel: {
        color: '#9ca3af',
      },
      splitLine: {
        lineStyle: {
          color: '#1f2937',
        },
      },
    },
    series,
  }

  return (
    <div className="h-56">
      <ReactEChartsCore echarts={echarts} option={option} style={{ height: '100%', width: '100%' }} />
    </div>
  )
}