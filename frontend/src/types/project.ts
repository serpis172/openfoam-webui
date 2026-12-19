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

export interface CpuCore {
  id: number
  package: number
  percent: number | null
}

export interface CpuPackage {
  id: number
  percent: number | null
  core_count: number
  cores: CpuCore[]
  temperature_c: number | null
  power_w: number | null
}

export interface CpuResources {
  total_percent: number | null
  physical_cpus: number
  core_count: number
  cores: CpuCore[]
  packages: CpuPackage[]
  temperature_c: number | null
  power_w: number | null
}

export interface MemoryResources {
  total_mb: number | null
  used_mb: number | null
  available_mb?: number | null
  percent: number | null
  swap_total_mb?: number | null
  swap_used_mb?: number | null
  swap_percent?: number | null
  temperature_c?: number | null
  power_w?: number | null
}

export interface GpuResources {
  index: number
  name: string
  kind?: string
  utilization_percent: number | null
  memory_used_mb: number | null
  memory_total_mb: number | null
  temperature_c: number | null
  power_w: number | null
  power_limit_w?: number | null
}

export interface DiskResources {
  path?: string
  total_mb: number
  used_mb?: number
  free_mb: number
  used_percent: number
}

export interface SystemResources {
  timestamp: string
  cpu: CpuResources
  memory: MemoryResources
  gpus: GpuResources[]
  disk: DiskResources | null
}

export interface CreateProjectRequest {
  name: string
  description?: string
  solver?: string
  template?: string
}