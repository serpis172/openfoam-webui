// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/** echarts non disegna in jsdom: qui interessa l'opzione costruita
 * (quali serie entrano nel grafico e con quali punti). */
vi.mock('echarts-for-react/lib/core', () => ({
  default: ({ option }: { option: unknown }) => (
    <pre data-testid="option">{JSON.stringify(option)}</pre>
  ),
}))

import { ForcesChart } from '@/components/charts/ForcesChart'
import type { ForceSeriesPoint } from '@/api/runs'

const point = (over: Partial<ForceSeriesPoint>): ForceSeriesPoint => ({
  time: 1,
  fx: 0,
  fy: 0,
  fz: 0,
  mx: 0,
  my: 0,
  mz: 0,
  cd: null,
  cl: null,
  cm: null,
  ...over,
})

function option(): {
  series: { name: string; data: [number, number][] }[]
  legend: { data: string[] }
} {
  return JSON.parse(screen.getByTestId('option').textContent ?? '{}')
}

describe('ForcesChart', () => {
  afterEach(cleanup)

  it('spiega che manca la serie di forze', () => {
    render(<ForcesChart series={[]} />)
    expect(screen.getByText(/Nessuna serie di forze/)).toBeTruthy()
  })

  it('dice quando nessun coefficiente e calcolabile', () => {
    render(<ForcesChart series={[point({ time: 1 }), point({ time: 2 })]} />)
    expect(screen.getByText(/Coefficienti non calcolabili/)).toBeTruthy()
  })

  it('disegna solo i coefficienti presenti, punto per punto', () => {
    render(
      <ForcesChart
        series={[
          point({ time: 1, cd: 0.02, cl: null, cm: 0.1 }),
          point({ time: 2, cd: 0.03, cl: null, cm: null }),
        ]}
      />,
    )

    const built = option()
    expect(built.legend.data).toEqual(['Cd (resistenza)', 'Cm (momento)'])
    const cd = built.series.find((s) => s.name === 'Cd (resistenza)')
    expect(cd?.data).toEqual([
      [1, 0.02],
      [2, 0.03],
    ])
    // il punto senza Cm non entra nella serie del momento
    const cm = built.series.find((s) => s.name === 'Cm (momento)')
    expect(cm?.data).toEqual([[1, 0.1]])
    expect(built.series.some((s) => s.name === 'Cl (portanza)')).toBe(false)
  })
})
