import { create } from 'zustand'
import { defaultBoundaryConditions } from '@/lib/availablePatches'
import type { PhysicsConfig } from '@/types/physics'
import type { MeshSettings } from '@/types/mesh'
import type { BoundaryCondition } from '@/types/boundaryConditions'
import type { FunctionObjectConfig } from '@/types/functionObjects'

/** Impostazioni di esecuzione: prima erano costanti nascoste in
 * configMapping (velocita' 10 m/s, 100 iterazioni, ...) e l'utente non
 * poteva cambiarle. */
export interface RunSettings {
  velocity: number
  turbulenceIntensity: number
  endTime: number
  writeInterval: number
  deltaT: number
  cleanStart: boolean
  gpuExecutor: 'none' | 'omp' | 'cuda' | 'hip'
}

/** Tutto cio' che la UI configura per UN progetto. Viene salvato sul
 * server in ui_state.json (vedi useProjectPersistence). */
export interface PersistedState {
  version: 1
  geometryFileName: string | null
  meshSettings: MeshSettings
  physicsConfig: PhysicsConfig
  boundaryConditions: BoundaryCondition[]
  runSettings: RunSettings
  functionObjects: FunctionObjectConfig[]
}

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'

/** Migra lo stato salvato alla versione corrente (B3).
 * - versione assente (v0): campi mancanti riempiti dai default
 * - versione 1: accettata
 * - versione ignota/futura o valore non oggetto: null (default sicuri) */
export function migratePersistedState(raw: unknown): Partial<PersistedState> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const state = raw as Record<string, unknown>
  const version = state.version === undefined ? 0 : Number(state.version)
  if (version === 0 || version === 1) {
    return { ...(state as Partial<PersistedState>), version: 1 }
  }
  return null
}

interface WizardState extends PersistedState {
  /** File locale appena scelto: permette il preview istantaneo prima dell'upload. */
  geometryFile: File | null
  /** true dopo che lo stato del progetto aperto e' stato caricato dal server. */
  hydrated: boolean
  /** Contatore che sale a ogni modifica utente: il salvataggio automatico lo osserva. */
  revision: number
  /** Stato del caricamento di ui_state.json (B1). */
  loadStatus: LoadStatus
  loadError: string | null
  /** Incrementato da reload(): rilancia il caricamento dello stato UI. */
  reloadNonce: number
  /** Incrementato da retrySave(): forza un salvataggio immediato. */
  saveNonce: number

  setGeometryFile: (file: File | null) => void
  setGeometryFileName: (name: string | null) => void
  setMeshSettings: (settings: Partial<MeshSettings>) => void
  setPhysicsConfig: (config: Partial<PhysicsConfig>) => void
  setBoundaryConditions: (conditions: BoundaryCondition[]) => void
  setRunSettings: (settings: Partial<RunSettings>) => void
  setFunctionObjects: (objects: FunctionObjectConfig[]) => void
  hydrate: (state: Partial<PersistedState> | null) => void
  reset: () => void
  setLoadStatus: (status: LoadStatus, error?: string | null) => void
  reload: () => void
  retrySave: () => void
}

export const defaultMeshSettings: MeshSettings = {
  meshType: 'blockMesh',
  domainShape: 'box',
  dimension: '3d',
  globalSize: 0.1,
  surfaceRefinement: 3,
  volumeRefinement: 2,
  boundaryLayers: 3,
  firstLayerThickness: 0.001,
  growthRatio: 1.2,
  processors: 4,
  locationInMesh: [-0.8, -0.8, 0.8],
  domainMin: [-1, -1, -1],
  domainMax: [5, 1, 1],
  cells: [60, 20, 20],
  refinementDistances: [],
  refinementBoxes: [],
}

export const defaultPhysicsConfig: PhysicsConfig = {
  analysisType: 'steady',
  compressibility: 'incompressible',
  thermal: 'isothermal',
  turbulenceModel: 'kOmegaSST',
  solver: 'simpleFoam',
  materialId: 'air',
  multiphase: false,
  rho2: 1.0,
  nu2: 1.48e-5,
  surfaceTension: 0.07,
  initialAlpha: 0.5,
  temperature: 300,
  gravity: [0, 0, -9.81],
}

export const defaultRunSettings: RunSettings = {
  velocity: 10,
  turbulenceIntensity: 0.05,
  endTime: 1000,
  writeInterval: 100,
  deltaT: 1,
  cleanStart: true,
  gpuExecutor: 'none',
}

const initial = (): PersistedState => ({
  version: 1,
  geometryFileName: null,
  meshSettings: defaultMeshSettings,
  physicsConfig: defaultPhysicsConfig,
  boundaryConditions: [],
  runSettings: defaultRunSettings,
  functionObjects: [],
})

export const useWizardStore = create<WizardState>((set) => ({
  ...initial(),
  geometryFile: null,
  hydrated: false,
  revision: 0,
  loadStatus: 'idle',
  loadError: null,
  reloadNonce: 0,
  saveNonce: 0,

  // Solo anteprima locale: il nome della geometria del progetto si imposta
  // dopo che l'upload e' riuscito, altrimenti ui_state.json salverebbe un
  // nome senza file sul server (il viewport poi riceveva 404).
  setGeometryFile: (file) => set({ geometryFile: file }),
  setGeometryFileName: (name) => set((s) => ({ geometryFileName: name, revision: s.revision + 1 })),
  setMeshSettings: (settings) =>
    set((s) => ({ meshSettings: { ...s.meshSettings, ...settings }, revision: s.revision + 1 })),
  setPhysicsConfig: (config) =>
    set((s) => ({ physicsConfig: { ...s.physicsConfig, ...config }, revision: s.revision + 1 })),
  setBoundaryConditions: (conditions) =>
    set((s) => ({ boundaryConditions: conditions, revision: s.revision + 1 })),
  setRunSettings: (settings) =>
    set((s) => ({ runSettings: { ...s.runSettings, ...settings }, revision: s.revision + 1 })),
  setFunctionObjects: (objects) =>
    set((s) => ({ functionObjects: objects, revision: s.revision + 1 })),

  // hydrate/reset NON incrementano revision: caricare lo stato dal server
  // non deve innescare un salvataggio identico
  hydrate: (rawState) =>
    set((s) => {
      const base = initial()
      const state = rawState == null ? null : migratePersistedState(rawState)
      const meshSettings = { ...base.meshSettings, ...(state?.meshSettings ?? {}) }
      const geometryFileName = state?.geometryFileName ?? base.geometryFileName
      // P0-1: un progetto nuovo (o con stato vuoto) riceve le BC predefinite,
      // altrimenti 0/U resta con boundaryField vuoto e il solver non parte.
      const incomingBc = state?.boundaryConditions
      const boundaryConditions = (incomingBc && incomingBc.length > 0)
        ? incomingBc
        : ((state === null)
          ? defaultBoundaryConditions(meshSettings, geometryFileName)
          : (incomingBc ?? []))
      return {
        ...base,
        ...(state ?? {}),
        meshSettings,
        physicsConfig: { ...base.physicsConfig, ...(state?.physicsConfig ?? {}) },
        runSettings: { ...base.runSettings, ...(state?.runSettings ?? {}) },
        functionObjects: state?.functionObjects ?? [],
        boundaryConditions,
        geometryFile: null,
        hydrated: true,
        loadStatus: 'ready',
        loadError: null,
        revision: s.revision,
      }
    }),
  reset: () =>
    set((s) => ({
      ...initial(),
      geometryFile: null,
      hydrated: false,
      revision: s.revision,
      loadStatus: 'idle',
      loadError: null,
    })),
  setLoadStatus: (status, error = null) => set({ loadStatus: status, loadError: error }),
  reload: () => set((s) => ({ reloadNonce: s.reloadNonce + 1 })),
  retrySave: () => set((s) => ({ saveNonce: s.saveNonce + 1 })),
}))
