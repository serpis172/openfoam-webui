// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('echarts-for-react/lib/core', () => ({
  default: ({ option }: { option: unknown }) => (
    <div data-testid="chart" data-option={JSON.stringify(option)} />
  ),
}))
vi.mock('echarts/core', () => ({ use: vi.fn() }))
vi.mock('echarts/charts', () => ({ LineChart: {} }))
vi.mock('echarts/components', () => ({ GridComponent: {}, LegendComponent: {}, TooltipComponent: {} }))
vi.mock('echarts/renderers', () => ({ CanvasRenderer: {} }))

import { CompareChart } from '@/components/charts/CompareChart'

describe('CompareChart', () => {
  afterEach(cleanup)

  it('spiega quando non ci sono serie', () => {
    render(<CompareChart series={[]} />)
    expect(screen.getByText('Nessun dato da confrontare')).toBeTruthy()
  })

  it('disegna serie continue e tratteggiate con scala log', () => {
    render(
      <CompareChart
        logY
        xName="iterazione"
        series={[
          { name: 'U A', data: [[1, 10], [2, 5]], color: '#f00' },
          { name: 'U B', data: [[1, 8]], color: '#0f0', dashed: true },
        ]}
      />,
    )

    const option = JSON.parse(screen.getByTestId('chart').getAttribute('data-option')!)
    expect(option.yAxis.type).toBe('log')
    expect(option.xAxis.name).toBe('iterazione')
    expect(option.legend.data).toEqual(['U A', 'U B'])
    expect(option.series[0].lineStyle.type).toBe('solid')
    expect(option.series[1].lineStyle.type).toBe('dashed')
  })
})
