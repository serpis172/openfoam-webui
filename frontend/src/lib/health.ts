/** Risposta di GET /api/health, condivisa da SettingsPage e DashboardPanels. */
export interface Health {
  status: string
  app?: string
  version?: string
  redis: boolean
  auth_required?: boolean
  worker?: boolean
  queue?: number | null
  disk?: { free_mb: number; total_mb: number; used_percent: number } | null
}
