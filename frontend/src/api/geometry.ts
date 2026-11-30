import { get, post } from './client'

/**
 * Metriche geometriche calcolate dal backend sullo STL
 * (`backend/app/stl_geometry.py`). Il browser non puo' calcolarle: dopo un
 * reload non ha piu' il file, mentre il server ce l'ha sempre.
 */
export interface GeometryAnalysis {
  case_id: string
  stl_file: string | null
  triangles: number
  vertices: number
  bounds_min: [number, number, number]
  bounds_max: [number, number, number]
  size: [number, number, number]
  surface_area: number
  volume: number
  frontal_area: number
  characteristic_length: number
  degenerate_triangles: number
  orientation_outward: boolean
  /** null quando la geometria e' troppo grande per il controllo topologico. */
  topology_checked: boolean
  closed: boolean | null
  boundary_edges: number | null
  non_manifold_edges: number | null
  inconsistent_edges: number | null
  duplicate_triangles: number | null
  advice: string[]
}

export interface GeometryRepair {
  case_id: string
  source_file: string
  repaired_file: string
  summary: {
    input_triangles: number
    degenerate_removed: number
    duplicate_removed: number
    flipped_triangles: number
    welded_vertices: number
    components: number
    inverted_components: number
  }
  before: GeometryAnalysis
  after: GeometryAnalysis
}

export const geometryApi = {
  analyse: (caseId: string, stlFile: string) =>
    get<GeometryAnalysis>(`/cases/${caseId}/geometry`, { stl_file: stlFile }),

  repair: (caseId: string, stlFile: string) =>
    post<GeometryRepair>(
      `/cases/${caseId}/geometry/repair?stl_file=${encodeURIComponent(stlFile)}`
    ),
}
