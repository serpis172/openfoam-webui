// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/runs', () => ({
  runsApi: { logs: vi.fn(), logContent: vi.fn(), downloadLog: vi.fn() },
}))

import { runsApi } from '@/api/runs'
import { LogViewer } from '@/components/panels/LogViewer'

const logs = vi.mocked(runsApi.logs)
const logContent = vi.mocked(runsApi.logContent)
const downloadLog = vi.mocked(runsApi.downloadLog)

function renderViewer(props: { liveLines?: string[]; connected?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <LogViewer
        projectId="c1"
        liveLines={props.liveLines ?? []}
        connected={props.connected ?? false}
      />
    </QueryClientProvider>,
  )
}

describe('LogViewer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    logs.mockResolvedValue({
      case_id: 'c1',
      logs: [
        { name: 'log.blockMesh', size: 2048, tail: [] },
        { name: 'log.simpleFoam', size: 4096, tail: [] },
      ],
    })
    logContent.mockResolvedValue({
      log: '',
      size: 10,
      tail: ['riga uno', 'riga due'],
      query: null,
    })
  })

  afterEach(cleanup)

  it('apre il primo file e ne mostra la coda', async () => {
    const { container } = renderViewer()

    await waitFor(() =>
      expect(logContent).toHaveBeenCalledWith('c1', 'log.blockMesh', { tail: 100, q: undefined }),
    )

    expect(await screen.findByText(/riga uno/)).toBeTruthy()
    const select = screen.getByLabelText('File di log') as HTMLSelectElement
    expect(select.value).toBe('log.blockMesh')
    expect(container.textContent).toContain('log.simpleFoam (4 kB)')
  })

  it('cerca nella coda e riporta quante righe trova', async () => {
    const { container } = renderViewer()
    await waitFor(() => expect(logContent).toHaveBeenCalled())

    logContent.mockResolvedValue({
      log: '',
      size: 10,
      tail: ['errore: divergenza'],
      query: 'errore',
      matches: 2,
      scanned: 3,
    })

    fireEvent.change(screen.getByLabelText('Cerca nei log'), { target: { value: 'errore' } })
    fireEvent.click(screen.getByTitle('Cerca'))

    await waitFor(() =>
      expect(logContent).toHaveBeenLastCalledWith('c1', 'log.blockMesh', { tail: 100, q: 'errore' }),
    )
    expect(await screen.findByText('errore: divergenza')).toBeTruthy()
    expect(container.textContent).toContain('2 righe trovate su 3 esaminate')

    fireEvent.click(screen.getByText('Togli filtro'))
    await waitFor(() => expect(container.textContent).not.toContain('righe trovate'))
  })

  it('dice quando nessuna riga contiene la stringa', async () => {
    const { container } = renderViewer()
    await waitFor(() => expect(logContent).toHaveBeenCalled())

    logContent.mockResolvedValue({
      log: '',
      size: 10,
      tail: [],
      query: 'assente',
      matches: 0,
      scanned: 12,
    })

    fireEvent.change(screen.getByLabelText('Cerca nei log'), { target: { value: 'assente' } })
    fireEvent.click(screen.getByTitle('Cerca'))

    await waitFor(() =>
      expect(container.textContent).toContain('Nessuna riga contiene questa stringa.'),
    )
    expect(container.textContent).toContain('0 righe trovate su 12 esaminate')
  })

  // le due modifiche stanno in test separati: cambiare la coda fa ripartire
  // anche la query dell'elenco file, che puo' azzerare la selezione mentre
  // il nuovo elenco sta arrivando
  it('cambia il numero di righe mostrate', async () => {
    renderViewer()
    await waitFor(() => expect(logContent).toHaveBeenCalled())

    fireEvent.change(screen.getByLabelText('Righe da mostrare'), { target: { value: '500' } })

    await waitFor(() =>
      expect(logContent).toHaveBeenLastCalledWith('c1', 'log.blockMesh', {
        tail: 500,
        q: undefined,
      }),
    )
  })

  it('cambia file di log', async () => {
    renderViewer()
    await waitFor(() => expect(logContent).toHaveBeenCalled())

    fireEvent.change(screen.getByLabelText('File di log'), {
      target: { value: 'log.simpleFoam' },
    })

    await waitFor(() =>
      expect(logContent).toHaveBeenLastCalledWith('c1', 'log.simpleFoam', {
        tail: 100,
        q: undefined,
      }),
    )
  })

  it('scarica il file di log selezionato', async () => {
    renderViewer()
    await waitFor(() => expect(logContent).toHaveBeenCalled())

    fireEvent.click(screen.getByTitle('Scarica il file di log completo'))

    expect(downloadLog).toHaveBeenCalledWith('c1', 'log.blockMesh')
  })

  it('con la WebSocket connessa usa le righe live', async () => {
    const { container } = renderViewer({ connected: true, liveLines: ['evento dal vivo'] })

    expect(await screen.findByText('evento dal vivo')).toBeTruthy()
    const select = screen.getByLabelText('File di log') as HTMLSelectElement
    expect(select.value).toBe('__live__')
    expect(container.textContent).toContain('Live (eventi WebSocket)')
    expect(logContent).not.toHaveBeenCalled()
  })

  it('senza file di log lo dice', async () => {
    logs.mockResolvedValue({ case_id: 'c1', logs: [] })
    renderViewer()

    await waitFor(() =>
      expect(screen.getAllByText('Nessun log disponibile').length).toBeGreaterThan(0),
    )
    expect(screen.getByTitle('Scarica il file di log completo')).toHaveProperty('disabled', true)
  })
})
