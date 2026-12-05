// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCaseEvents } from '@/hooks/useCaseEvents'

/** WebSocket finta: la socket reale non esiste in jsdom e serve controllo
 * esplicito su aperture/chiusure per verificare la policy di riconnessione. */
class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  readonly url: string
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: unknown) => void) | null = null
  onclose: ((ev: { code: number }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  sent: string[] = []
  closed = false

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  send(data: string) {
    this.sent.push(data)
  }

  close() {
    this.closed = true
  }

  /** apertura lato server */
  open() {
    act(() => this.onopen?.({}))
  }

  /** chiusura lato server con il codice dato */
  serverClose(code: number) {
    act(() => this.onclose?.({ code }))
  }
}

const socket = (i: number) => FakeWebSocket.instances[i]

describe('useCaseEvents', () => {
  beforeEach(() => {
    FakeWebSocket.instances = []
    vi.stubGlobal('WebSocket', FakeWebSocket)
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('apre la socket del caso e segna connected', () => {
    const { result } = renderHook(() => useCaseEvents('case-1'))
    expect(FakeWebSocket.instances).toHaveLength(1)
    expect(socket(0).url).toBe('ws://localhost:3000/api/jobs/case/case-1/ws')
    socket(0).open()
    expect(result.current.connected).toBe(true)
    expect(result.current.error).toBeNull()
  })

  it('si riconnette con backoff esponenziale dopo una chiusura non fatale', () => {
    const { result } = renderHook(() => useCaseEvents('case-1'))
    socket(0).open()
    socket(0).serverClose(1006)
    expect(result.current.connected).toBe(false)
    expect(result.current.error).toBeNull()

    // 500 * 2^1 = 1000ms: un millisecondo prima non deve ancora ritentare
    act(() => void vi.advanceTimersByTime(999))
    expect(FakeWebSocket.instances).toHaveLength(1)
    act(() => void vi.advanceTimersByTime(1))
    expect(FakeWebSocket.instances).toHaveLength(2)

    // il tentativo successivo raddoppia l'attesa (2000ms)
    socket(1).serverClose(1006)
    act(() => void vi.advanceTimersByTime(1999))
    expect(FakeWebSocket.instances).toHaveLength(2)
    act(() => void vi.advanceTimersByTime(1))
    expect(FakeWebSocket.instances).toHaveLength(3)

    // una connessione riuscita azzera il contatore: il backoff riparte da 1000ms
    socket(2).open()
    socket(2).serverClose(1006)
    act(() => void vi.advanceTimersByTime(1000))
    expect(FakeWebSocket.instances).toHaveLength(4)
  })

  it.each([
    [4401, 'API key mancante o non valida'],
    [4404, 'caso non trovato'],
  ])('non ritenta piu\' dopo la chiusura fatale %i', (code, reason) => {
    const { result } = renderHook(() => useCaseEvents('case-1'))
    socket(0).serverClose(code)

    expect(result.current.connected).toBe(false)
    expect(result.current.error).toContain(reason)

    // nessun nuovo tentativo, nemmeno dopo molti minuti
    act(() => void vi.advanceTimersByTime(10 * 60 * 1000))
    expect(FakeWebSocket.instances).toHaveLength(1)

    // l'errore resta esposto alla UI
    expect(result.current.error).toContain(reason)
  })

  it('chiude la socket e annulla il retry allo smontaggio', () => {
    const { unmount } = renderHook(() => useCaseEvents('case-1'))
    socket(0).serverClose(1006) // retry programmato
    unmount()
    expect(socket(0).closed).toBe(true)

    act(() => void vi.advanceTimersByTime(60 * 1000))
    expect(FakeWebSocket.instances).toHaveLength(1)
  })
})
