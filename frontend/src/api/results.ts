import { apiClient, get } from './client'
import { decodeOfb, type OfbData } from '@/lib/ofb'

export interface ResultTime { index: number; time: number; file: string }
export interface ResultField { name: string; type: 'scalar' | 'vector'; min: number; max: number }
export interface ResultFields {
  time: ResultTime
  bounds: number[]
  n_cells: number
  fields: ResultField[]
}

async function fetchOfb(path: string, params: Record<string, unknown>): Promise<OfbData> {
  const res = await apiClient.get<ArrayBuffer>(path, { params, responseType: 'arraybuffer' })
  return decodeOfb(res.data)
}

// i messaggi d'errore del server arrivano come JSON anche con responseType
// arraybuffer: l'interceptor di client.ts non puo' leggerli, li decodifico qui
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e: unknown) {
    throw new Error((e instanceof Error ? e.message : '') || 'Errore nel calcolo del risultato')
  }
}

export const resultsApi = {
  times: (caseId: string) => get<{ times: ResultTime[] }>(`/results/${caseId}/times`),
  fields: (caseId: string, time?: number) => get<ResultFields>(`/results/${caseId}/fields`, { time }),
  surface: (caseId: string, time?: number) => guarded(() => fetchOfb(`/results/${caseId}/surface`, { time })),
  slice: (caseId: string, p: { normal: string; position: number; time?: number }) =>
    guarded(() => fetchOfb(`/results/${caseId}/slice`, p)),
  clip: (caseId: string, p: { normal: string; position: number; invert: boolean; time?: number }) =>
    guarded(() => fetchOfb(`/results/${caseId}/clip`, p)),
  streamlines: (caseId: string, p: { seeds: number; time?: number }) =>
    guarded(() => fetchOfb(`/results/${caseId}/streamlines`, p)),
  isosurface: (caseId: string, p: { field: string; value?: number; time?: number }) =>
    guarded(() => fetchOfb(`/results/${caseId}/isosurface`, p)),
}
