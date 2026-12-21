import { get, post, del, downloadBlob } from './client'
import type { Run, Residuals } from '@/types/run'

export interface JobStatus {
  job_id: string
  state: 'PENDING' | 'STARTED' | 'SUCCESS' | 'FAILURE' | 'REVOKED' | string
  /** Stato mappato dal backend: queued, preparing, meshing, running, completed, failed, cancelled. */
  status?: string
  kind?: string
  info: Record<string, unknown>
  progress?: number | null
  started_at?: string | null
  /** Ultime righe del log dello step corrente (prova che il job sta girando). */
  log_tail?: string[]
  /** null = non applicabile; false = worker Celery non risponde mentre il job e' in coda. */
  worker_online?: boolean | null
}

interface RawRun {
  id: string
  case_id: string
  kind?: string
  status: Run['status']
  current_step?: string | null
  progress?: number | null
  processors?: number | null
  started_at?: string | null
  finished_at?: string | null
  error?: string | null
}

export interface LogFile {
  name: string
  size: number
  tail: string[]
}

export interface LogContent {
  log: string
  size: number
  tail: string[]
  query: string | null
  matches?: number
  scanned?: number
}

export interface ForceSeriesPoint {
  time: number
  fx: number
  fy: number
  fz: number
  mx: number
  my: number
  mz: number
  cd: number | null
  cl: number | null
  cm: number | null
}

export interface ForceReference {
  velocity: number
  area: number
  rho: number
  chord: number
  origin: number[]
  drag_axis: string
  lift_axis: string
  moment_axis: string
}

export interface ForceCoefficients {
  reference: ForceReference
  samples: number
  series: ForceSeriesPoint[]
  center_of_pressure: number[] | null
  balance: { moment: number[]; coefficient: number | null } | null
}

export interface ForceQuery {
  velocity?: number
  area?: number
  rho?: number
  chord?: number
  drag_axis?: string
  lift_axis?: string
  moment_axis?: string
}

export interface ComparedRun {
  job_id: string
  kind: string
  dispatched_at: string | null
  residuals: Residuals
  forces: Omit<ForceSeriesPoint, 'cd' | 'cl' | 'cm'>[]
}

export interface ComparePayload {
  case_id: string
  run_a: ComparedRun
  run_b: ComparedRun
}

export const runsApi = {
  start: (caseId: string, processors?: number) =>
    post<{ job_id: string; case_id: string }>('/jobs/run', {
      case_id: caseId,
      processors,
    }),

  // ponytail: GET /jobs/{id} risponde {job_id, state, info} (stato
  // Celery grezzo), non un oggetto Run - erano tipi diversi, l'any
  // implicito nascondeva il mismatch. Per l'elenco run storiche usa
  // list(), che quello si' restituisce Run[] veri dal backend.
  status: (jobId: string) => get<JobStatus>(`/jobs/${jobId}`),

  cancel: (jobId: string) =>
    post<{ status: string }>(`/jobs/${jobId}/cancel`),

  /** Elimina una run conclusa dallo storico del caso. Il backend risponde
   * 409 se la run è ancora in corso. */
  remove: (caseId: string, runId: string) =>
    del<{ status: string; case_id: string; run_id: string }>(`/jobs/case/${caseId}/runs/${runId}`),

  list: async (caseId: string): Promise<Run[]> => {
    const res = await get<{ case_id: string; runs: RawRun[] }>(`/jobs/case/${caseId}/runs`)
    return res.runs.map(r => ({
      id: r.id,
      projectId: r.case_id,
      kind: r.kind ?? 'run',
      status: r.status,
      progress: typeof r.progress === 'number' ? r.progress : 0,
      currentStep: r.current_step || '-',
      cores: r.processors ?? 1,
      startedAt: r.started_at ?? undefined,
      finishedAt: r.finished_at ?? undefined,
      error: r.error ?? undefined,
    }))
  },

  residuals: (caseId: string) =>
    get<{ case_id: string; residuals: Residuals }>(`/jobs/case/${caseId}/residuals`),

  logs: (caseId: string, tail = 100) =>
    get<{ case_id: string; logs: LogFile[] }>(`/jobs/case/${caseId}/logs`, { tail }),

  /** Coda di un singolo log. Con `q` filtra le righe che contengono la
   *  stringa (case-insensitive) e riporta quante ne ha trovate. */
  logContent: (caseId: string, logName: string, params: { tail?: number; q?: string } = {}) =>
    get<LogContent>(`/jobs/case/${caseId}/log/${encodeURIComponent(logName)}`, params),

  /** Scarica il log intero via axios: un <a href> non manderebbe l'header
   *  cookie di sessione HttpOnly; nessuna header API key nel browser. */
  downloadLog: (caseId: string, logName: string) =>
    downloadBlob(`/jobs/case/${caseId}/log/${encodeURIComponent(logName)}/download`, logName),

  /** Cd, Cl, Cm nel tempo + centro di pressione e bilanciamento. */
  forces: (caseId: string, params: ForceQuery = {}) =>
    get<{ case_id: string } & ForceCoefficients>(`/jobs/case/${caseId}/forces`, params),

  /** Confronto tra due run archiviate (residui + forze). */
  compare: (caseId: string, runA: string, runB: string) =>
    get<ComparePayload>(`/jobs/case/${caseId}/compare`, { run_a: runA, run_b: runB }),

  /** Report PDF del caso (mesh, BC, residui, Cd/Cl/Cm). */
  downloadReport: (caseId: string) =>
    downloadBlob(`/jobs/case/${caseId}/report/export`, `${caseId}-report.pdf`),
}
