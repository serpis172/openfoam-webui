import { create } from 'zustand'

/** Job di meshing attivo per progetto, salvato nel browser: cambiando
 * sezione (Fisica, BC, ecc.) e tornando su Mesh la barra di caricamento
 * riprende invece di sparire. */
export interface MeshJobEntry {
  jobId: string
  startedAt: string
}

interface MeshJobState {
  jobs: Record<string, MeshJobEntry>
  setJob: (projectId: string, entry: MeshJobEntry) => void
  clearJob: (projectId: string) => void
}

const STORAGE_KEY = 'ofw.meshJobs'

function readJobs(): Record<string, MeshJobEntry> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, MeshJobEntry>)
      : {}
  } catch {
    return {}
  }
}

function persist(jobs: Record<string, MeshJobEntry>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(jobs))
  } catch {
    // storage negato: il job resta solo in memoria per questa sessione
  }
}

export const useMeshJobStore = create<MeshJobState>((set, get) => ({
  jobs: readJobs(),
  setJob: (projectId, entry) => {
    const jobs = { ...get().jobs, [projectId]: entry }
    persist(jobs)
    set({ jobs })
  },
  clearJob: (projectId) => {
    const jobs = { ...get().jobs }
    delete jobs[projectId]
    persist(jobs)
    set({ jobs })
  },
}))
