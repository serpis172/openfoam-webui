// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** La pagina Risultati carica i controlli del viewer (query proprie): qui
 * interessa solo che il pannello forze sia presente e usi l'endpoint giusto. */
vi.mock('react-router-dom', () => ({ useParams: () => ({ projectId: 'c1' }) }))
vi.mock('@/features/results/ResultsControls', () => ({ ResultsControls: () => null }))
vi.mock('@/features/results/ResultsExport', () => ({ ResultsExport: () => null }))
vi.mock('@/features/results/RunCompare', () => ({ RunCompare: () => null }))
vi.mock('@/components/charts/ForcesChart', () => ({
  ForcesChart: ({ series }: { series: unknown[] }) => <div>serie {series.length}</div>,
}))
vi.mock('@/api/runs', () => ({ runsApi: { forces: vi.fn() } }))

import { runsApi } from '@/api/runs'
import { ResultsPage } from '@/features/results/ResultsPage'

const forces = vi.mocked(runsApi.forces)

const payload = {
  case_id: 'c1',
  reference: {
    velocity: 10,
    area: 1,
    rho: 1.225,
    chord: 1,
    origin: [0, 0, 0],
    drag_axis: 'x',
    lift_axis: 'z',
    moment_axis: 'y',
  },
  samples: 1,
  series: [
    { time: 1, fx: 2.5, fy: 0, fz: 0, mx: 0, my: 2, mz: 0, cd: 0.0204, cl: 0, cm: 0.0326 },
  ],
  center_of_pressure: [0, -0.8, 0],
  balance: { moment: [0, 0, 0], coefficient: 0 },
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ResultsPage />
    </QueryClientProvider>,
  )
}

describe('ResultsPage forze', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    forces.mockResolvedValue(payload as never)
  })

  afterEach(cleanup)

  it('mostra Cd, Cl, Cm e il centro di pressione', async () => {
    const { container } = renderPage()

    expect(await screen.findByText('Forze e coefficienti')).toBeTruthy()
    await waitFor(() => expect(container.textContent).toContain('0.0204'))
    expect(container.textContent).toContain('0.0326')
    expect(container.textContent).toContain('x = 0.00000')
    expect(container.textContent).toContain('y = -0.80000')
    expect(container.textContent).toContain('momento residuo')
  })

  it('chiede i coefficienti al caso della pagina', async () => {
    renderPage()

    await waitFor(() => expect(forces).toHaveBeenCalledTimes(1))
    expect(forces.mock.calls[0][0]).toBe('c1')
    expect(forces.mock.calls[0][1]).toMatchObject({ area: 1, rho: 1.225, chord: 1 })
  })

  it('spiega quando manca il postProcessing delle forze', async () => {
    forces.mockRejectedValue(new Error('404'))
    const { container } = renderPage()

    await waitFor(() =>
      expect(container.textContent).toContain('Nessun dato di forze disponibile'),
    )
  })
})
