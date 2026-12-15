// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/api/runs', () => ({ runsApi: { list: vi.fn(), compare: vi.fn() } }))
vi.mock('@/components/charts/CompareChart', () => ({
  CompareChart: ({ series, logY }: { series: { name: string }[]; logY?: boolean }) => (
    <div data-testid="chart">{series.map((s) => s.name).join(',')}{logY ? ' log' : ''}</div>
  ),
}))

import { runsApi } from '@/api/runs'
import { RunCompare } from '@/features/results/RunCompare'

const list = vi.mocked(runsApi.list)
const compare = vi.mocked(runsApi.compare)

function renderCompare() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <RunCompare caseId="c1" />
    </QueryClientProvider>,
  )
}

describe('RunCompare', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    list.mockResolvedValue([
      { id: 'run-newer', projectId: 'c1', status: 'completed', progress: 0, currentStep: '-', cores: 2, startedAt: '2026-12-15T11:00:00Z' },
      { id: 'run-older', projectId: 'c1', status: 'completed', progress: 0, currentStep: '-', cores: 2, startedAt: '2026-12-15T10:00:00Z' },
    ] as never)
    compare.mockResolvedValue({
      case_id: 'c1',
      run_a: {
        job_id: 'run-older',
        kind: 'run',
        dispatched_at: '2026-12-15T10:00:00Z',
        residuals: { p: [0.1, 0.01] },
        forces: [{ time: 1, fx: 1, fy: 0, fz: 0, mx: 0, my: 0, mz: 0 }],
      },
      run_b: {
        job_id: 'run-newer',
        kind: 'run',
        dispatched_at: '2026-12-15T11:00:00Z',
        residuals: { p: [0.2, 0.001] },
        forces: [{ time: 1, fx: 1, fy: 0, fz: 3, mx: 0, my: 0, mz: 0 }],
      },
    })
  })
  afterEach(cleanup)

  it('confronta la run piu\u2019 vecchia con la piu\u2019 recente', async () => {
    renderCompare()

    expect(await screen.findByText('Confronta run')).toBeTruthy()
    await waitFor(() => expect(compare).toHaveBeenCalledWith('c1', 'run-older', 'run-newer'))
    const charts = await screen.findAllByTestId('chart')
    expect(charts[0].textContent).toContain('p A')
    expect(charts[0].textContent).toContain('p B')
    expect(charts[0].textContent).toContain('log')
    expect(charts[1].textContent).toContain('Forza A')
    expect(charts[1].textContent).toContain('Forza B')
  })

  it('chiede almeno due run', async () => {
    list.mockResolvedValue([
      { id: 'run-older', projectId: 'c1', status: 'completed', progress: 0, currentStep: '-', cores: 2 },
    ] as never)
    renderCompare()

    expect(await screen.findByText(/Servono almeno due run/)).toBeTruthy()
  })

  it('mostra l\u2019errore del backend quando manca l\u2019archivio', async () => {
    compare.mockRejectedValue(new Error('Run B non trovata'))
    renderCompare()

    expect(await screen.findByText('Run B non trovata')).toBeTruthy()
  })
})
