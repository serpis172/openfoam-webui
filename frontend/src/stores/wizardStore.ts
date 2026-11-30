import { create } from 'zustand'
import type { PhysicsConfig } from '@/types/physics'
import type { MeshSettings } from '@/types/mesh'
import type { BoundaryCondition } from '@/types/boundaryConditions'
import { recommendedSolver, configToWizard } from '@/lib/configMapping'
import { reconcileBoundaries } from '@/lib/patchBoundaries'

export type WizardStep =
  | 'geometry'
  | 'mesh'
  | 'physics'
  | 'materials'
  | 'boundaryConditions'
  | 'numerics'
  | 'simulationControl'
  | 'review'

interface WizardState {
  currentStep: WizardStep
  completedSteps: WizardStep[]

  geometryFile: File | null
  /** Nome del file STL selezionato per snappyHexMesh. Deve sopravvivere
   * al reload della pagina, quindi e' una stringa (il nome sul server),
   * non solo il File in memoria. */
  stlFileName: string | null
  meshSettings: MeshSettings
  physicsConfig: PhysicsConfig
  boundaryConditions: BoundaryCondition[]

  setStep: (step: WizardStep) => void
  completeStep: (step: WizardStep) => void
  setGeometryFile: (file: File | null) => void
  setStlFileName: (name: string | null) => void
  setMeshSettings: (settings: Partial<MeshSettings>) => void
  setPhysicsConfig: (config: Partial<PhysicsConfig>) => void
  setBoundaryConditions: (conditions: BoundaryCondition[]) => void
  /** Carica la configurazione salvata di un progetto. */
  hydrateFromConfig: (config: unknown) => void
}

// Patch generate da blockMesh: devono esistere sempre, altrimenti 0/U e
// 0/p vengono scritti con un boundaryField vuoto e il solver si ferma
// con "Cannot find patchField entry".
const defaultBoundaries: BoundaryCondition[] = [
  {
    id: 'bc_inlet',
    name: 'Inlet',
    patchName: 'inlet',
    type: 'velocityInlet',
    parameters: { velocity: [10, 0, 0] },
    faceIds: [],
    color: '#60a5fa',
    valid: true,
    errors: [],
  },
  {
    id: 'bc_outlet',
    name: 'Outlet',
    patchName: 'outlet',
    type: 'pressureOutlet',
    parameters: { pressure: 0 },
    faceIds: [],
    color: '#34d399',
    valid: true,
    errors: [],
  },
  {
    id: 'bc_walls',
    name: 'Walls',
    patchName: 'walls',
    type: 'wall',
    parameters: {},
    faceIds: [],
    color: '#f59e0b',
    valid: true,
    errors: [],
  },
]

const defaultMeshSettings: MeshSettings = {
  meshType: 'blockMesh',
  globalSize: 0.1,
  minCellSize: null,
  surfaceRefinement: 3,
  volumeRefinement: 2,
  boundaryLayers: 3,
  firstLayerThickness: 0.001,
  growthRatio: 1.2,
  processors: 4,
  cfmeshDomain: 'internal',
  domainMin: [-1, -1, -1],
  domainMax: [5, 1, 1],
  cells: [60, 20, 20],
  // Angolo del dominio, non l'origine: (0,0,0) cade dentro la geometria
  // nella maggior parte dei casi e snappyHexMesh produce 0 celle.
  locationInMesh: [-0.9, -0.9, -0.9],
  refinementDistances: [],
  refinementBoxes: [],
  // Regole classiche del calcolo esterno: 1 lunghezza a monte, 3 a valle,
  // 1 lateralmente. Sono i default di backend/app/domain_auto.py.
  domainUpstream: 1,
  domainDownstream: 3,
  domainLateral: 1,
  domainVertical: 1,
}

const defaultPhysicsConfig: PhysicsConfig = {
  analysisType: 'steady',
  compressibility: 'incompressible',
  thermal: 'isothermal',
  turbulenceModel: 'kOmegaSST',
  solver: 'simpleFoam',
  materialId: 'air',
  temperature: 300,
  gravity: [0, 0, -9.81],
}

export const useWizardStore = create<WizardState>((set) => ({
  currentStep: 'geometry',
  completedSteps: [],

  geometryFile: null,
  stlFileName: null,
  meshSettings: defaultMeshSettings,
  physicsConfig: defaultPhysicsConfig,
  boundaryConditions: defaultBoundaries,

  setStep: (step) => set({ currentStep: step }),
  completeStep: (step) => set((state) => ({
    completedSteps: state.completedSteps.includes(step)
      ? state.completedSteps
      : [...state.completedSteps, step],
  })),
  setGeometryFile: (file) => set({ geometryFile: file }),
  setStlFileName: (name) => set((state) => {
    const stlFileName = name ?? null

    // Le boundary condition seguono le patch che il mesher produce davvero:
    // con snappyHexMesh (o cfMesh interno) nasce una patch col nome del file
    // STL, con cfMesh esterno l'oggetto diventa `walls` e quella patch non
    // esiste. Aggiungerla/toglierla qui rende lineare il flusso "carica STL
    // -> scegli mesher -> genera": senza, il backend rifiuta la config per
    // una patch mancante o inesistente.
    return {
      stlFileName,
      boundaryConditions: reconcileBoundaries(
        state.meshSettings,
        stlFileName,
        state.boundaryConditions,
      ),
    }
  }),
  setMeshSettings: (settings) => set((state) => {
    const meshSettings = { ...state.meshSettings, ...settings }

    return {
      meshSettings,
      boundaryConditions: reconcileBoundaries(
        meshSettings,
        state.stlFileName,
        state.boundaryConditions,
      ),
    }
  }),
  setPhysicsConfig: (config) => set((state) => {
    const merged = { ...state.physicsConfig, ...config }
    // Il solver segue sempre le scelte di analisi/comprimibilita'/termica:
    // prima l'utente vedeva "rhoPimpleFoam" nel pannello ma la config
    // salvata restava simpleFoam. Un solver passato esplicitamente
    // (idratazione, scelta manuale) ha la precedenza.
    if (config.solver === undefined) {
      merged.solver = recommendedSolver(merged)
    }
    return { physicsConfig: merged }
  }),
  setBoundaryConditions: (conditions) => set({ boundaryConditions: conditions }),

  hydrateFromConfig: (config) => {
    const hydrated = configToWizard(config)
    if (!hydrated) return

    set((state) => ({
      meshSettings: { ...state.meshSettings, ...hydrated.meshSettings },
      physicsConfig: { ...state.physicsConfig, ...hydrated.physicsConfig },
      // Un caso senza boundary condition nel file non deve cancellare i
      // default: meglio una config valida che 0/U vuoto.
      boundaryConditions: hydrated.boundaryConditions.length > 0
        ? hydrated.boundaryConditions
        : state.boundaryConditions,
      stlFileName: hydrated.stlFileName,
      geometryFile: null,
    }))
  },
}))
