export type ProjectStatus = 'draft' | 'ready' | 'running' | 'completed' | 'failed'

export interface Project {
  id: string
  name: string
  description?: string
  solver: string
  status: ProjectStatus
  createdAt: string
  updatedAt: string
  thumbnailUrl?: string
  tags: string[]
  lastRunId?: string
  /** true se il worker ha prodotto una miniatura dei risultati */
  hasThumbnail?: boolean
  owner?: string | null
  sharedWith?: string[]
}

export interface ProjectListResponse {
  items: Project[]
  total: number
  page: number
  size: number
}

export interface ActiveRun {
  case_id: string
  case_name: string
  run_id: string
  kind: string
  status: string
  step?: string | null
  started_at?: string | null
}

export interface CasesSummary {
  total: number
  running: ActiveRun[]
}

export interface CreateProjectRequest {
  name: string
  description?: string
  solver?: string
  template?: string
}