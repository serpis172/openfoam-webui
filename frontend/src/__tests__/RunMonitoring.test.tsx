// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** stato restituito da useCaseEvents: il componente e' testato sui suoi due
 * percorsi (WebSocket / polling REST) senza aprire socket reali */
const hook = vi.hoisted(() => ({
  current: {
    connected: false,
    residuals: {},
    lines: [],
    step: null,
    lastEvent: null,
    error: null,
  } as Record<string, unknown>,
}))

vi.mock('@/hooks/useCaseEvents', () => ({ useCaseEvents: () => hook.current }))
// grafici e console reali trascinano echarts/three: qui serve solo il
// comportamento del contenitore (quale sorgente dati viene usata)
vi.mock('@/components/charts/ResidualsChart', () => ({ ResidualsChart: () => null }))
vi.mock('@/components/panels/LogConsole', () => ({ LogConsole: () => null }))
vi.mock('@/api/runs', () => ({ runsApi: { residuals: vi.fn(), logs: vi.fn() } }))

import { runsApi } from '@/api/runs'
import { RunMonitoring } from '@/features/simulation/RunMonitoring'

const residuals = vi.mocked(runsApi.residuals)
const logs = vi.mocked(runsApi.logs)

const events = () => ({
  connected: false,
  residuals: {},
  lines: [],
  step: null,
  lastEvent: null,
  error: null,
})

function renderMonitoring() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <RunMonitoring projectId="p1" />
    </QueryClientProvider>,
  )
}

describe('RunMonitoring', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hook.current = events()
    residuals.mockResolvedValue({ residuals: {} } as never)
    logs.mockResolvedValue({ logs: [] } as never)
  })

  afterEach(cleanup)

  it('senza WebSocket ripiega sul polling REST', async () => {
    const { container } = renderMonitoring()
    expect(container.textContent).toContain('Aggiornamento periodico')

    await waitFor(() => expect(residuals).toHaveBeenCalledWith('p1'))
    await waitFor(() => expect(logs).toHaveBeenCalledWith('p1'))
  })

  it('con la WebSocket connessa non interroga il REST', async () => {
    hook.current = { ...events(), connected: true, step: 'simpleFoam', lines: ['uno', 'due'] }
    const { container } = renderMonitoring()
    expect(container.textContent).toContain('Live (WebSocket)')

    await new Promise((r) => setTimeout(r, 100))
    expect(residuals).not.toHaveBeenCalled()
    expect(logs).not.toHaveBeenCalled()
  })

  it('mostra il motivo quando la socket non viene piu\' ritentata', () => {
    hook.current = { ...events(), error: 'Eventi live disattivati: caso non trovato.' }
    const { container } = renderMonitoring()
    expect(container.textContent).toContain('Eventi live disattivati: caso non trovato.')
    // senza WebSocket resta attivo il fallback: l'errore e' informativo
    expect(screen.getByRole('status').textContent).toContain('Eventi live disattivati')
  })
})
