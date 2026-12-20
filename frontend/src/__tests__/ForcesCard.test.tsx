// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/runs', () => ({ runsApi: { forces: vi.fn() } }))
vi.mock('@/api/projects', () => ({ projectsApi: { get: vi.fn() } }))
vi.mock('@/api/geometry', () => ({ geometryApi: { stats: vi.fn() } }))
vi.mock('@/components/charts/ForcesChart', () => ({
  ForcesChart: ({ series }: { series: unknown[] }) => <div>punti {series.length}</div>,
}))

import { runsApi } from '@/api/runs'
import { projectsApi } from '@/api/projects'
import { geometryApi } from '@/api/geometry'
import { ForcesCard } from '@/features/simulation/ForcesCard'

const forces = vi.mocked(runsApi.forces)
const getCase = vi.mocked(projectsApi.get)
const getStats = vi.mocked(geometryApi.stats)

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ForcesCard projectId="c1" />
    </QueryClientProvider>,
  )
}

describe('ForcesCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getCase.mockResolvedValue({
      meta: { id: 'c1' } as never,
      config: { physics: { velocity: [10, 0, 0], rho: 1.225 }, mesh: { stl_file: 'body.stl' } },
    })
    getStats.mockResolvedValue({ frontal_area: 1, characteristic_length: 1 })
  })

  afterEach(cleanup)

  it('mostra che non ci sono campioni', async () => {
    forces.mockResolvedValue({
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
      samples: 0,
      series: [],
      center_of_pressure: null,
      balance: null,
    } as never)

    const { container } = renderCard()

    await waitFor(() => expect(container.textContent).toContain('Nessun campione.'))
    expect(container.textContent).toContain('Non calcolabile')
    expect(container.textContent).toContain('punti 0')
    expect(container.textContent).toContain('Campioni')
  })

  it('rifiuta valori di riferimento non positivi', async () => {
    // un primo giro valido serve a far partire la query
    forces.mockResolvedValue({ case_id: 'c1', samples: 0, series: [] } as never)
    const { container } = renderCard()
    await waitFor(() => expect(forces).toHaveBeenCalledTimes(1))

    fireEvent.change(screen.getByLabelText('Area A [m²]'), { target: { value: '0' } })

    expect(container.textContent).toContain(
      'Velocità, area, densità e corda devono essere maggiori di zero.',
    )
    expect(forces).toHaveBeenCalledTimes(1)
  })

  it('usa l\'area scritta dall\'utente nella richiesta', async () => {
    forces.mockResolvedValue({ case_id: 'c1', samples: 0, series: [] } as never)
    renderCard()
    await waitFor(() => expect(forces).toHaveBeenCalledTimes(1))

    fireEvent.change(screen.getByLabelText('Area A [m²]'), { target: { value: '2.5' } })

    await waitFor(() =>
      expect(forces).toHaveBeenLastCalledWith(
        'c1',
        expect.objectContaining({ area: 2.5 }),
      ),
    )
  })

  it('parte dai riferimenti del caso (configurazione e geometria)', async () => {
    getCase.mockResolvedValue({
      meta: { id: 'c1' } as never,
      config: { physics: { velocity: [20, 0, 0], rho: 1.2 }, mesh: { stl_file: 'body.stl' } },
    })
    getStats.mockResolvedValue({ frontal_area: 2.5, characteristic_length: 0.75 })
    forces.mockResolvedValue({ case_id: 'c1', samples: 0, series: [] } as never)

    renderCard()

    await waitFor(() => {
      expect((screen.getByLabelText('Velocità V [m/s]') as HTMLInputElement).value).toBe('20')
      expect((screen.getByLabelText('Area A [m²]') as HTMLInputElement).value).toBe('2.5')
      expect((screen.getByLabelText('Densità ρ [kg/m³]') as HTMLInputElement).value).toBe('1.2')
      expect((screen.getByLabelText('Corda [m]') as HTMLInputElement).value).toBe('0.75')
    })
    await waitFor(() =>
      expect(forces).toHaveBeenLastCalledWith('c1', { velocity: 20, area: 2.5, rho: 1.2, chord: 0.75 }),
    )
    expect(getStats).toHaveBeenCalledWith('c1', 'body.stl')
  })

  it('spiega quando il caso non ha dati di forze', async () => {
    forces.mockRejectedValue(new Error('404'))
    const { container } = renderCard()

    await waitFor(() =>
      expect(container.textContent).toContain('Nessun dato di forze disponibile'),
    )
  })
})
