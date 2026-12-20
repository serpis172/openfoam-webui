import { useQuery } from '@tanstack/react-query'
import { metaApi, type MetaResponse } from '@/api/meta'

/** Legge /api/meta una volta per sessione; se fallisce i componenti usano il
 *  fallback locale (nessun blocco della UI). */
export function useMeta() {
  return useQuery<MetaResponse>({
    queryKey: ['meta'],
    queryFn: metaApi.get,
    staleTime: Infinity,
    retry: false,
  })
}
