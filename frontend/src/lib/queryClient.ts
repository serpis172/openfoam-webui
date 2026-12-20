import { QueryClient } from '@tanstack/react-query'

/** Default condivisi da tutte le query (Fase D1): una sola fonte per
 *  retry, focus e staleTime, cosi' i componenti non li ridefiniscono a mano. */
export const QUERY_STALE_TIME_MS = 30_000
export const QUERY_RETRY = 1

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: QUERY_RETRY,
        refetchOnWindowFocus: false,
        staleTime: QUERY_STALE_TIME_MS,
      },
    },
  })
}
