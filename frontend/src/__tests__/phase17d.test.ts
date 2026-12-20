import { describe, expect, it } from 'vitest'
import { createQueryClient, QUERY_RETRY, QUERY_STALE_TIME_MS } from '@/lib/queryClient'

describe('Fase D1 — default query condivisi', () => {
  it('usa staleTime e retry coerenti in tutta l app', () => {
    const qc = createQueryClient()
    const defaults = qc.getDefaultOptions()
    expect(defaults.queries?.staleTime).toBe(QUERY_STALE_TIME_MS)
    expect(defaults.queries?.staleTime).toBe(30_000)
    expect(defaults.queries?.retry).toBe(QUERY_RETRY)
    expect(defaults.queries?.refetchOnWindowFocus).toBe(false)
  })
})
