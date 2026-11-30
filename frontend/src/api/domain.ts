import { post } from './client'

export interface DomainSuggestionRequest {
  stl_file?: string
  upstream: number
  downstream: number
  lateral: number
  vertical: number
  cell_size?: number | null
}

export interface DomainSuggestion {
  case_id: string
  stl_file: string
  bounds_min: [number, number, number]
  bounds_max: [number, number, number]
  reference_length: number
  domain_min: [number, number, number]
  domain_max: [number, number, number]
  cells: [number, number, number]
  cell_size: number
  /** Area frontale dell'oggetto / area frontale del dominio. */
  blockage_ratio: number
}

/**
 * Dominio calcolato dal bounding box dell'STL sul server.
 *
 * Nel browser il file c'e' solo finche' la pagina resta aperta, quindi il
 * calcolo sta dove la geometria vive davvero. La risposta e' una proposta:
 * l'utente la applica e poi puo' correggerla a mano.
 */
export const domainApi = {
  suggest: (caseId: string, body: DomainSuggestionRequest) =>
    post<DomainSuggestion>(`/cases/${caseId}/domain-suggestion`, body),
}
