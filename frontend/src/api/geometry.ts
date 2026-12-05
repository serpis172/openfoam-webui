import { post } from './client'

export interface GeometryAnalysis {
  file: string
  repair: { requested: boolean; applied: boolean; actions: string[]; watertight_before: boolean; watertight_after: boolean }
  metrics: {
    vertices: number
    faces: number
    bounding_box: { min: number[]; max: number[] }
    extents: number[]
    characteristic_length: number
    frontal_area: number
    surface_area: number
    volume: number | null
    watertight: boolean
  }
  flow: {
    velocity: number
    nu: number
    reynolds: number
    regime: 'laminar' | 'turbulent'
    turbulence_model: string
    laminar: boolean
    reasons: string[]
    first_cell_height_yplus1: number
    first_cell_height_yplus30: number
    suggested_first_layer_thickness: number
  }
  suggested: {
    domain_min: [number, number, number]
    domain_max: [number, number, number]
    location_in_mesh: [number, number, number]
    base_cell_size: number
    cells: [number, number, number]
    surface_refinement: number
    blockage_ratio: number
  }
  warnings: string[]
}

export const geometryApi = {
  analyze: (caseId: string, body: { stl_file: string; velocity: number; nu: number; target_yplus?: number; repair?: boolean }) =>
    post<GeometryAnalysis>(`/geometry/${caseId}/analyze`, body),
}
