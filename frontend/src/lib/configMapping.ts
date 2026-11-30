import type { MeshSettings } from '@/types/mesh'
import type { PhysicsConfig } from '@/types/physics'
import type { BoundaryCondition, BCType } from '@/types/boundaryConditions'
import { MATERIALS, getMaterial } from '@/lib/materials'

// Deve restare sincronizzato con backend/app/models.py ALLOWED_SOLVERS
// e ALLOWED_TURBULENCE_MODELS: il backend rifiuta (422) qualunque cosa
// fuori da questi due insiemi, per bloccare injection nei dict OpenFOAM.
// interFoam non e' supportato: e' un solver multifase che richiede campi
// (alpha.water, phaseProperties) che il generatore non produce.
const BACKEND_ALLOWED_SOLVERS = new Set([
  'simpleFoam', 'pimpleFoam', 'pisoFoam', 'icoFoam',
  'rhoSimpleFoam', 'rhoPimpleFoam', 'buoyantSimpleFoam', 'buoyantPimpleFoam',
])

const STEADY_SOLVERS = new Set(['simpleFoam', 'rhoSimpleFoam', 'buoyantSimpleFoam'])
const COMPRESSIBLE_SOLVERS = new Set([
  'rhoSimpleFoam', 'rhoPimpleFoam', 'buoyantSimpleFoam', 'buoyantPimpleFoam',
])
const BUOYANT_SOLVERS = new Set(['buoyantSimpleFoam', 'buoyantPimpleFoam'])
// Modelli RAS supportati (gli stessi di ALLOWED_TURBULENCE_MODELS nel
// backend). 'LES' non e' un RASModel: richiede un simulationType e un
// turbulenceProperties strutturati diversamente, quindi chi lo seleziona
// viene bloccato con un messaggio chiaro invece di mandare al worker una
// config che verrebbe interpretata male.
const TURBULENCE_MODELS = new Set([
  'kOmegaSST', 'kEpsilon', 'SpalartAllmaras', 'realizableKE', 'RNGkEpsilon',
])

export class ConfigMappingError extends Error {}

function vector3(value: unknown, fallback: [number, number, number]): [number, number, number] {
  if (Array.isArray(value) && value.length === 3 && value.every(v => typeof v === 'number')) {
    return [value[0], value[1], value[2]]
  }
  return fallback
}

export function recommendedSolver(physics: PhysicsConfig): string {
  if (physics.thermal === 'heatTransfer') {
    return physics.analysisType === 'steady' ? 'buoyantSimpleFoam' : 'buoyantPimpleFoam'
  }
  if (physics.compressibility === 'compressible') {
    return physics.analysisType === 'steady' ? 'rhoSimpleFoam' : 'rhoPimpleFoam'
  }
  return physics.analysisType === 'steady' ? 'simpleFoam' : 'pimpleFoam'
}

export function mapPhysicsConfig(physics: PhysicsConfig) {
  if (!BACKEND_ALLOWED_SOLVERS.has(physics.solver)) {
    throw new ConfigMappingError(`Solver "${physics.solver}" non supportato dal backend.`)
  }

  if (COMPRESSIBLE_SOLVERS.has(physics.solver) && physics.materialId !== 'air') {
    // Stesso vincolo del backend (models.py), replicato qui per un
    // feedback immediato invece di scoprirlo solo al salvataggio.
    throw new ConfigMappingError(
      `Il solver ${physics.solver} (comprimibile/scambio termico) supporta solo Aria come fluido: ${physics.materialId} richiederebbe un modello termodinamico non ancora implementato.`
    )
  }

  const turbulence = physics.turbulenceModel === 'laminar'
    ? 'kOmegaSST' // valore placeholder, ignorato quando laminar=true
    : TURBULENCE_MODELS.has(physics.turbulenceModel)
      ? physics.turbulenceModel
      : undefined

  if (!turbulence) {
    throw new ConfigMappingError(
      `Modello di turbolenza "${physics.turbulenceModel}" non ancora supportato dal backend.`
    )
  }

  const material = getMaterial(physics.materialId)

  return {
    solver: physics.solver,
    fluid: physics.materialId,
    nu: physics.referenceValues?.viscosity ?? material.kinematicViscosity ?? 1.5e-5,
    rho: physics.referenceValues?.density ?? material.density,
    turbulence,
    laminar: physics.turbulenceModel === 'laminar',
    velocity: physics.referenceValues ? [physics.referenceValues.velocity, 0, 0] : [10, 0, 0],
    pressure: physics.pressure ?? 0,
    temperature: physics.temperature ?? 300,
    gravity: physics.gravity ?? [0, 0, -9.81],
    end_time: 1000,
    write_interval: 100,
    delta_t: 1,
  }
}

export function mapMeshSettings(mesh: MeshSettings, stlFileName?: string | null) {
  // Sia snappyHexMesh sia cfMesh partono da una superficie: senza STL il
  // worker fallirebbe dopo aver accodato il job (e ripulito il caso).
  if (mesh.meshType !== 'blockMesh' && !stlFileName) {
    throw new ConfigMappingError(
      `${mesh.meshType} richiede una geometria STL: caricala e selezionala nella pagina Geometria (o imposta il file STL qui).`
    )
  }

  return {
    mesh_type: mesh.meshType,
    // Significativo solo per cfMesh; il backend valida comunque il valore
    // (internal | external) perche' finisce nella scelta del surfaceFile.
    cfmesh_domain: mesh.meshType === 'cfMesh' ? mesh.cfmeshDomain ?? 'internal' : 'internal',
    domain_min: [...mesh.domainMin],
    domain_max: [...mesh.domainMax],
    cells: mesh.cells.map(Math.round),
    stl_file: stlFileName ?? '',
    location_in_mesh: [...mesh.locationInMesh],
    surface_refinement: mesh.surfaceRefinement,
    refinement_levels: mesh.volumeRefinement,
    layers: mesh.boundaryLayers,
    first_layer_thickness: mesh.firstLayerThickness,
    growth_ratio: mesh.growthRatio,
    processors: mesh.processors,
    refinement_distances: mesh.refinementDistances.map(d => ({
      distance: d.distance,
      level: d.level,
    })),
    refinement_boxes: mesh.refinementBoxes.map(b => ({
      name: b.name,
      min: [...b.min],
      max: [...b.max],
      level: b.level,
    })),
    // cfMesh ragiona per dimensioni assolute, non per conteggi: la
    // "dimensione globale" dello slider e' il maxCellSize di meshDict.
    max_cell_size: mesh.meshType === 'cfMesh' ? mesh.globalSize : null,
    // minCellSize esiste solo in meshDict di cfMesh; per gli altri mesher
    // resta null e il generatore lo ignora.
    min_cell_size: mesh.meshType === 'cfMesh' ? mesh.minCellSize : null,
  }
}

// Una sola tabella: il tipo del patch mesh (patch_type) e le condizioni U/p
// vengono decisi insieme. Con due mappe separate le due meta' potevano
// divergere (es. una parete mobile con patch_type "patch").
const BC_MAP: Record<string, { U_type: string; p_type: string; patch_type: string }> = {
  velocityInlet: { U_type: 'fixedValue', p_type: 'zeroGradient', patch_type: 'patch' },
  pressureInlet: { U_type: 'zeroGradient', p_type: 'fixedValue', patch_type: 'patch' },
  pressureOutlet: { U_type: 'zeroGradient', p_type: 'fixedValue', patch_type: 'patch' },
  wall: { U_type: 'noSlip', p_type: 'zeroGradient', patch_type: 'wall' },
  movingWall: { U_type: 'movingWallVelocity', p_type: 'zeroGradient', patch_type: 'wall' },
  noSlipWall: { U_type: 'noSlip', p_type: 'zeroGradient', patch_type: 'wall' },
  slipWall: { U_type: 'slip', p_type: 'zeroGradient', patch_type: 'wall' },
  symmetry: { U_type: 'symmetry', p_type: 'symmetry', patch_type: 'symmetry' },
  empty: { U_type: 'empty', p_type: 'empty', patch_type: 'empty' },
  wedge: { U_type: 'wedge', p_type: 'wedge', patch_type: 'wedge' },
}

const DEFAULT_BC_MAPPING = { U_type: 'zeroGradient', p_type: 'zeroGradient', patch_type: 'patch' }

export function mapBoundaryConditions(boundaries: BoundaryCondition[]) {
  return boundaries.map(bc => {
    const mapped = BC_MAP[bc.type] ?? DEFAULT_BC_MAPPING
    const velocity = (bc.parameters?.velocity as number[]) ?? [0, 0, 0]

    const temperatureType = (bc.parameters?.temperatureType as string) ?? 'zeroGradient'
    const temperatureValue = (bc.parameters?.temperature as number) ?? 300

    return {
      name: bc.patchName || bc.name,
      patch_type: mapped.patch_type,
      U_type: mapped.U_type,
      U_value: velocity,
      p_type: mapped.p_type,
      p_value: (bc.parameters?.pressure as number) ?? 0,
      T_type: temperatureType,
      T_value: temperatureValue,
    }
  })
}

export function buildCaseConfig(input: {
  physics: PhysicsConfig
  mesh: MeshSettings
  boundaries: BoundaryCondition[]
  stlFileName?: string | null
}) {
  const wallPatchNames = input.boundaries
    .filter(bc => (BC_MAP[bc.type] ?? DEFAULT_BC_MAPPING).patch_type === 'wall')
    .map(bc => bc.patchName || bc.name)

  // Report del calore scambiato alle pareti: attivato automaticamente per
  // i solver termici, non serve un pannello dedicato.
  const functionObjects = (BUOYANT_SOLVERS.has(input.physics.solver) && wallPatchNames.length > 0)
    ? [{ type: 'wallHeatFlux', name: 'wallHeatFlux', patches: wallPatchNames, fields: [], rho: 1.225, origin: [0, 0, 0], probe_locations: [] }]
    : []

  return {
    physics: mapPhysicsConfig(input.physics),
    mesh: mapMeshSettings(input.mesh, input.stlFileName),
    boundaries: mapBoundaryConditions(input.boundaries),
    function_objects: functionObjects,
    run: { clean_start: true, vtk_all_times: false, run_check_mesh: true },
  }
}

/* ------------------------------------------------------------------ *
 * Direzione inversa: config del server -> stato del wizard.
 *
 * Serve quando si apre un progetto esistente (o si ricarica la pagina):
 * senza questa direzione il wizard ripartiva sempre dai default e il
 * primo salvataggio sovrascriveva silenziosamente la configurazione
 * salvata sul server con geometria, dominio e boundary condition vuoti.
 * ------------------------------------------------------------------ */

function inferMaterial(fluid: unknown, nu: unknown): string {
  if (typeof fluid === 'string' && MATERIALS.some(m => m.id === fluid)) {
    return fluid
  }
  if (typeof nu === 'number') {
    const closest = MATERIALS.reduce((best, material) =>
      Math.abs((material.kinematicViscosity ?? 0) - nu) < Math.abs((best.kinematicViscosity ?? 0) - nu)
        ? material
        : best
    )
    if (Math.abs((closest.kinematicViscosity ?? 0) - nu) / Math.max(nu, 1e-12) < 0.25) {
      return closest.id
    }
  }
  return 'air'
}

export function hydratePhysics(raw: any): Partial<PhysicsConfig> {
  if (!raw || typeof raw !== 'object') return {}

  const solver = typeof raw.solver === 'string' && BACKEND_ALLOWED_SOLVERS.has(raw.solver)
    ? raw.solver
    : 'simpleFoam'

  const turbulenceModel = raw.laminar
    ? 'laminar'
    : (typeof raw.turbulence === 'string' && TURBULENCE_MODELS.has(raw.turbulence)
      ? raw.turbulence
      : 'kOmegaSST')

  const velocity = Array.isArray(raw.velocity) ? Number(raw.velocity[0]) : 10

  return {
    solver,
    analysisType: STEADY_SOLVERS.has(solver) ? 'steady' : 'transient',
    compressibility: COMPRESSIBLE_SOLVERS.has(solver) ? 'compressible' : 'incompressible',
    thermal: BUOYANT_SOLVERS.has(solver) ? 'heatTransfer' : 'isothermal',
    turbulenceModel: turbulenceModel as PhysicsConfig['turbulenceModel'],
    materialId: inferMaterial(raw.fluid, raw.nu),
    temperature: typeof raw.temperature === 'number' ? raw.temperature : 300,
    pressure: typeof raw.pressure === 'number' ? raw.pressure : 0,
    gravity: vector3(raw.gravity, [0, 0, -9.81]),
    referenceValues: {
      velocity: Number.isFinite(velocity) ? velocity : 10,
      length: 1,
      density: typeof raw.rho === 'number' ? raw.rho : 1.225,
      viscosity: typeof raw.nu === 'number' ? raw.nu : 1.5e-5,
    },
  }
}

export function hydrateMesh(raw: any): Partial<MeshSettings> {
  if (!raw || typeof raw !== 'object') return {}

  const domainMin = vector3(raw.domain_min, [-1, -1, -1])
  const domainMax = vector3(raw.domain_max, [5, 1, 1])
  const cellsRaw = vector3(raw.cells as any, [60, 20, 20]).map(n => Math.max(1, Math.round(n))) as [number, number, number]

  const sizes = [0, 1, 2].map(i => (domainMax[i] - domainMin[i]) / cellsRaw[i])
  const globalSize = sizes.reduce((a, b) => a + b, 0) / 3

  // Prima qui cfMesh cadeva su blockMesh: riaprendo un progetto cfMesh il
  // wizard mostrava una mesh strutturata e il salvataggio successivo
  // riscriveva la config con un mesher diverso da quello scelto.
  const meshType: MeshSettings['meshType'] =
    raw.mesh_type === 'snappyHexMesh'
      ? 'snappyHexMesh'
      : raw.mesh_type === 'cfMesh'
        ? 'cfMesh'
        : 'blockMesh'

  return {
    meshType,
    cfmeshDomain: raw.cfmesh_domain === 'external' ? 'external' : 'internal',
    domainMin,
    domainMax,
    cells: cellsRaw,
    globalSize: Number.isFinite(globalSize) && globalSize > 0 ? globalSize : 0.1,
    // I margini del dominio automatico non sono nella config OpenFOAM (sono
    // input del calcolo, non del caso): restano quelli di default dello
    // store e non vengono sovrascritti all'idratazione.
    // Il default deve stare nel fluido: l'angolo del dominio e' quasi
    // sempre fuori dal solido, l'origine quasi mai.
    locationInMesh: vector3(raw.location_in_mesh, [
      domainMin[0] + (domainMax[0] - domainMin[0]) * 0.05,
      domainMin[1] + (domainMax[1] - domainMin[1]) * 0.05,
      domainMin[2] + (domainMax[2] - domainMin[2]) * 0.05,
    ]),
    minCellSize: typeof raw.min_cell_size === 'number' ? raw.min_cell_size : null,
    surfaceRefinement: typeof raw.surface_refinement === 'number' ? raw.surface_refinement : 3,
    volumeRefinement: typeof raw.refinement_levels === 'number' ? raw.refinement_levels : 2,
    boundaryLayers: typeof raw.layers === 'number' ? raw.layers : 3,
    firstLayerThickness: typeof raw.first_layer_thickness === 'number' ? raw.first_layer_thickness : 0.001,
    growthRatio: typeof raw.growth_ratio === 'number' ? raw.growth_ratio : 1.2,
    processors: typeof raw.processors === 'number' ? raw.processors : 4,
    refinementDistances: Array.isArray(raw.refinement_distances)
      ? raw.refinement_distances
          .filter((d: any) => d && typeof d.distance === 'number' && typeof d.level === 'number')
          .map((d: any) => ({ distance: d.distance, level: d.level }))
      : [],
    refinementBoxes: Array.isArray(raw.refinement_boxes)
      ? raw.refinement_boxes
          .filter((b: any) => b && typeof b.name === 'string')
          .map((b: any) => ({
            name: b.name,
            min: vector3(b.min, [0, 0, 0]),
            max: vector3(b.max, [0, 0, 0]),
            level: typeof b.level === 'number' ? b.level : 0,
          }))
      : [],
  }
}

function bcTypeFromBackend(raw: any): BCType {
  const patchType = raw.patch_type
  if (patchType === 'symmetry' || patchType === 'symmetryPlane') return 'symmetry'
  if (patchType === 'empty') return 'empty'
  if (patchType === 'wedge') return 'wedge'
  if (patchType === 'wall') {
    if (raw.U_type === 'slip') return 'slipWall'
    if (raw.U_type === 'movingWallVelocity') return 'movingWall'
    return 'noSlipWall'
  }
  if (raw.U_type === 'fixedValue') return 'velocityInlet'
  if (raw.p_type === 'fixedValue') return 'pressureOutlet'
  return 'velocityInlet'
}

export function hydrateBoundaries(raw: unknown): BoundaryCondition[] {
  if (!Array.isArray(raw)) return []

  return raw
    .filter((bc: any) => bc && typeof bc.name === 'string')
    .map((bc: any, index: number) => {
      const type = bcTypeFromBackend(bc)
      return {
        id: `bc_${index}_${bc.name}`,
        name: bc.name,
        patchName: bc.name,
        type,
        parameters: {
          velocity: vector3(bc.U_value, [0, 0, 0]),
          pressure: typeof bc.p_value === 'number' ? bc.p_value : 0,
          temperatureType: typeof bc.T_type === 'string' ? bc.T_type : 'zeroGradient',
          temperature: typeof bc.T_value === 'number' ? bc.T_value : 300,
        },
        faceIds: [],
        color: '#60a5fa',
        valid: true,
        errors: [],
      }
    })
}

export interface HydratedWizard {
  meshSettings: Partial<MeshSettings>
  physicsConfig: Partial<PhysicsConfig>
  boundaryConditions: BoundaryCondition[]
  stlFileName: string | null
}

export function configToWizard(config: any): HydratedWizard | null {
  if (!config || typeof config !== 'object' || Object.keys(config).length === 0) {
    return null
  }

  const stl = typeof config.mesh?.stl_file === 'string' ? config.mesh.stl_file : ''
  const stlFileName = stl ? stl.split(/[\\/]/).pop() || null : null

  return {
    meshSettings: hydrateMesh(config.mesh),
    physicsConfig: hydratePhysics(config.physics),
    boundaryConditions: hydrateBoundaries(config.boundaries),
    stlFileName,
  }
}
