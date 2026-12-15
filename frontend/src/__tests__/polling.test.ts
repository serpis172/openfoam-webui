// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pollWhileVisible } from '@/lib/polling'

describe('pollWhileVisible', () => {
  afterEach(() => vi.restoreAllMocks())

  it('restituisce l intervallo quando la scheda è visibile e si ferma quando è nascosta', () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const poll = pollWhileVisible(3000)

    expect(poll({ state: { data: null } })).toBe(3000)

    hidden.mockReturnValue(true)
    expect(poll({ state: { data: null } })).toBe(false)
  })

  it('non valuta la funzione quando la scheda è nascosta', () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const fn = vi.fn(() => 3000)
    const poll = pollWhileVisible(fn)

    expect(poll({ state: { data: null } })).toBe(false)
    expect(fn).not.toHaveBeenCalled()
  })

  it('passa la query alla funzione quando la scheda è visibile', () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const poll = pollWhileVisible((q) =>
      (q.state.data as { status: string }[] | undefined)?.some((r) => r.status === 'running') ? 3000 : 10000,
    )

    expect(poll({ state: { data: [{ status: 'running' }] } })).toBe(3000)
    expect(poll({ state: { data: [{ status: 'completed' }] } })).toBe(10000)
    expect(poll({ state: { data: undefined } })).toBe(10000)
  })
})
