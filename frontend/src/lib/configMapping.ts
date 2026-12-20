import type { MeshSettings } from '@/types/mesh'
import type { PhysicsConfig } from '@/types/physics'
import type { BoundaryCondition } from '@/types/boundaryConditions'
import type { RunSettings } from '@/stores/wizardStore'
import type { FunctionObjectConfig } from '@/types/functionObjects'
import { getMaterial } from '@/lib/materials'

// Deve restare sincronizzato con backend/app/models.py ALLOWED_SOLVERS
// e ALLOWED_TURBULENCE_MODELS: il backend rifiuta (422) qualunque cosa
// fuori da questi due insiemi, per bloccare injection nei dict OpenFOAM.
const BACKEND_ALLOWED_SOLVERS = new Set([
  'simpleFoam', 'pimpleFoam', 'pisoFoam', 'icoFoam',
  'rhoSimpleFoam', 'rhoPimpleFoam', 'buoyantSimpleFoam', 'buoyantPimpleFoam',
  'interFoam',
])

const TURBULENCE_MODEL_MAP: Record<string, string> = {
  kOmegaSST: 'kOmegaSST',
  kEpsilon: 'kEpsilon',
  SpalartAllmaras: 'SpalartAllmaras',
  // OpenFOAM li scrive con simulationType LES: WALE e' il modello SGS,
  // kOmegaSSTDES e' il DES ibrido SST (vedi foam_templates/dicts.py).
  LES: 'WALE',
  DES: 'kOmegaSSTDES',
}

// Le proprietà materiale vengono da materials.ts (frontend/src/lib), la
// stessa lista che popola MaterialSelector.tsx: prima erano due copie
// diverse ("Olio" esisteva nella UI ma non qui sotto, e cadeva
// silenziosamente sui valori dell'Aria).

export class ConfigMappingError extends Error {}

function toSnakeVector(v: [number, number, number]): number[] {
  return [v[0], v[1], v[2]]
}

export function mapPhysicsConfig(physics: PhysicsConfig, run?: RunSettings) {
  if (!BACKEND_ALLOWED_SOLVERS.has(physics.solver)) {
    throw new ConfigMappingError(`Solver "${physics.solver}" non supportato dal backend.`)
  }

  const BUOYANT_SOLVERS_LOCAL = new Set(['buoyantSimpleFoam', 'buoyantPimpleFoam'])
  if (BUOYANT_SOLVERS_LOCAL.has(physics.solver) && physics.materialId !== 'air') {
    // ponytail: stesso vincolo del backend (models.py), replicato qui
    // per un feedback immediato invece di scoprirlo solo al salvataggio.
    // I solver buoyant qui usano equationOfState perfectGas (valido per
    // un gas): un liquido richiederebbe un modello Boussinesq con un
    // coefficiente di dilatazione termica che questa UI non raccoglie.
    throw new ConfigMappingError(
      `Il solver ${physics.solver} (scambio termico) supporta solo Aria come fluido: ${physics.materialId} richiederebbe un modello non ancora implementato.`
    )
  }

  const turbulence = physics.turbulenceModel === 'laminar'
    ? 'kOmegaSST' // valore placeholder, ignorato quando laminar=true
    : TURBULENCE_MODEL_MAP[physics.turbulenceModel]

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
    velocity: [run?.velocity ?? physics.referenceValues?.velocity ?? 10, 0, 0],
    pressure: physics.pressure ?? 0,
    temperature: physics.temperature ?? 300,
    gravity: physics.gravity ?? [0, 0, -9.81],
    end_time: run?.endTime ?? 1000,
    write_interval: run?.writeInterval ?? 100,
    delta_t: run?.deltaT ?? 1,
    // Parametri della seconda fase: il backend li usa solo con interFoam.
    ...(physics.solver === 'interFoam'
      ? {
          rho2: physics.rho2 ?? 1.0,
          nu2: physics.nu2 ?? 1.48e-5,
          surface_tension: physics.surfaceTension ?? 0.07,
          initial_alpha: physics.initialAlpha ?? 0.5,
        }
      : {}),
  }
}

export function mapMeshSettings(mesh: MeshSettings, stlFileName?: string) {
  const dimension = mesh.dimension ?? '3d'
  // Solo blockMesh crea i patch front/back del caso 2D: con snappyHexMesh o
  // cfMesh il solver fallirebbe subito. Il backend rifiuta la stessa
  // combinazione; qui il messaggio arriva prima, in italiano, durante la
  // validazione.
  if (dimension !== '3d' && mesh.meshType !== 'blockMesh') {
    throw new ConfigMappingError(
      `La dimensione ${dimension} e' disponibile solo con blockMesh: ${mesh.meshType} non crea i patch front/back. Scegli blockMesh oppure torna a 3D.`
    )
  }
  const domainShape = mesh.domainShape ?? 'box'
  if (domainShape !== 'box' && (mesh.meshType !== 'blockMesh' || dimension !== '3d')) {
    throw new ConfigMappingError(
      `La forma dominio "${domainShape}" e' disponibile solo con blockMesh in 3D.`
    )
  }
  const cells = toSnakeVector(mesh.cells).map(Math.round)
  if (dimension === '2d') cells[2] = 1
  return {
    mesh_type: mesh.meshType,
    domain_shape: domainShape,
    dimension,
    // Solo cfMesh li usa: dimensione massima di cella = global size della
    // UI, minima un ottavo (cfMesh rifiuta min > boundary cell size).
    max_cell_size: mesh.globalSize,
    min_cell_size: mesh.globalSize / 8,
    cfmesh_domain: mesh.cfmeshDomain ?? 'internal',
    domain_min: toSnakeVector(mesh.domainMin),
    domain_max: toSnakeVector(mesh.domainMax),
    cells,
    stl_file: stlFileName ?? '',
    location_in_mesh: toSnakeVector(mesh.locationInMesh),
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
  }
}

const BC_TYPE_MAP: Record<string, { U_type: string; p_type: string }> = {
  velocityInlet: { U_type: 'fixedValue', p_type: 'zeroGradient' },
  pressureInlet: { U_type: 'zeroGradient', p_type: 'fixedValue' },
  pressureOutlet: { U_type: 'zeroGradient', p_type: 'fixedValue' },
  flowRateInlet: { U_type: 'fixedValue', p_type: 'zeroGradient' },
  wall: { U_type: 'noSlip', p_type: 'zeroGradient' },
  movingWall: { U_type: 'movingWallVelocity', p_type: 'zeroGradient' },
  noSlipWall: { U_type: 'noSlip', p_type: 'zeroGradient' },
  slipWall: { U_type: 'slip', p_type: 'zeroGradient' },
  symmetry: { U_type: 'symmetry', p_type: 'symmetry' },
  cyclic: { U_type: 'cyclic', p_type: 'cyclic' },
  empty: { U_type: 'empty', p_type: 'empty' },
  wedge: { U_type: 'wedge', p_type: 'wedge' },
}

export function mapBoundaryConditions(
  boundaries: BoundaryCondition[],
  opts?: { velocity?: number; length?: number; intensity?: number },
) {
  const U = opts?.velocity ?? 10
  const L = opts?.length ?? 1
  const I = opts?.intensity ?? 0.05
  const CMU = 0.09
  const k = 1.5 * Math.pow(I * U, 2)
  const omega = Math.pow(k, 0.5) / (Math.pow(CMU, 0.25) * L)
  const derivedK = Math.max(k, 1e-9)
  const derivedOmega = Math.max(omega, 1e-9)

  if (!boundaries || boundaries.length === 0) {
    throw new ConfigMappingError(
      'Aggiungi le condizioni al contorno: senza, 0/U non ha nessuna patch e il solver non parte.'
    )
  }
  const cyclicWithoutPair = boundaries.find(bc => bc.type === 'cyclic')
  if (cyclicWithoutPair) {
    // ponytail: OpenFOAM richiede che un patch "cyclic" dichiari il suo
    // neighbourPatch accoppiato nel boundary file - la UI qui non
    // raccoglie quell'accoppiamento. Meglio bloccare con un errore
    // chiaro che scrivere un boundary file che il solver rifiuta a
    // runtime con un messaggio criptico.
    throw new ConfigMappingError(
      `La boundary condition "${cyclicWithoutPair.name}" è di tipo cyclic, non ancora supportato: richiede un neighbourPatch accoppiato che questa UI non permette ancora di configurare. Usa un altro tipo.`
    )
  }

  return boundaries.map(bc => {
    const mapped = BC_TYPE_MAP[bc.type] ?? { U_type: 'zeroGradient', p_type: 'zeroGradient' }
    const velocity = (bc.parameters?.velocity as number[]) ?? [0, 0, 0]

    let patchType = 'patch'
    if (bc.type === 'wall' || bc.type === 'movingWall' || bc.type === 'noSlipWall' || bc.type === 'slipWall') {
      patchType = 'wall'
    } else if (bc.type === 'symmetry') {
      patchType = 'symmetry'
    } else if (bc.type === 'empty') {
      patchType = 'empty'
    } else if (bc.type === 'wedge') {
      patchType = 'wedge'
    }

    // Temperatura: presente solo se l'utente l'ha impostata in
    // BCEditDialog (parete calda/fredda, o temperatura di un flusso in
    // ingresso). Default onesto: zeroGradient (adiabatica, nessuno
    // scambio termico), non un valore inventato.
    const temperatureType = (bc.parameters?.temperatureType as string) ?? 'zeroGradient'
    const temperatureValue = (bc.parameters?.temperature as number) ?? 300

    return {
      name: bc.patchName || bc.name,
      patch_type: patchType,
      U_type: mapped.U_type,
      U_value: velocity,
      p_type: mapped.p_type,
      p_value: (bc.parameters?.pressure as number) ?? 0,
      T_type: temperatureType,
      T_value: temperatureValue,
      k_type: 'fixedValue',
      k_value: derivedK,
      omega_type: 'fixedValue',
      omega_value: derivedOmega,
    }
  })
}

const BUOYANT_SOLVERS = new Set(['buoyantSimpleFoam', 'buoyantPimpleFoam'])

export function buildCaseConfig(input: {
  physics: PhysicsConfig
  mesh: MeshSettings
  boundaries: BoundaryCondition[]
  stlFileName?: string
  run?: RunSettings
  functionObjects?: FunctionObjectConfig[]
}) {
  const wallPatchNames = input.boundaries
    .filter(bc => bc.type === 'wall' || bc.type === 'movingWall' || bc.type === 'noSlipWall' || bc.type === 'slipWall')
    .map(bc => bc.patchName || bc.name)

  // ponytail: report del calore scambiato alle pareti attivato in
  // automatico per i solver termici, non serve un pannello dedicato
  // per una cosa che ha senso sempre in questo caso - se non ci sono
  // pareti non viene aggiunto nulla di inutile.
  // Se l'utente ha configurato function objects dal pannello, usali cosi'
  // come sono; altrimenti mantieni il comportamento precedente
  // (forces automatico sulle pareti, wallHeatFlux per i solver termici).
  interface MappedFunctionObject {
    type: string
    name: string
    patches: string[]
    fields: string[]
    rho?: number
    origin?: number[]
    probe_locations?: unknown[]
  }
  let functionObjects: MappedFunctionObject[]
  if (input.functionObjects && input.functionObjects.length > 0) {
    functionObjects = input.functionObjects.map(fo => ({
      type: fo.type,
      name: fo.name,
      patches: fo.patches,
      fields: fo.fields,
      rho: fo.rho,
      origin: fo.origin,
      probe_locations: fo.probe_locations,
    }))
  } else {
    functionObjects = []
    if (wallPatchNames.length > 0) {
      functionObjects.push({ type: 'forces', name: 'forces', patches: wallPatchNames, fields: [], rho: 1.225, origin: [0, 0, 0], probe_locations: [] })
    }
    if (BUOYANT_SOLVERS.has(input.physics.solver) && wallPatchNames.length > 0) {
      functionObjects.push({ type: 'wallHeatFlux', name: 'wallHeatFlux', patches: wallPatchNames, fields: [], rho: 1.225, origin: [0, 0, 0], probe_locations: [] })
    }
  }

  const boundaries = mapBoundaryConditions(input.boundaries, {
    velocity: input.run?.velocity ?? input.physics.referenceValues?.velocity ?? 10,
    length: input.physics.referenceValues?.length ?? 1,
    intensity: input.run?.turbulenceIntensity ?? 0.05,
  })

  // Caso 2D: OpenFOAM vuole una entry per OGNI patch della mesh. Se l'utente
  // ha scelto 2D dopo aver definito le BC, front/back mancano e il solver si
  // fermerebbe con "Cannot find patchField entry". Le si aggiunge qui, con il
  // tipo empty che e' l'unico corretto per le facce di un caso 2D.
  const dimension = input.mesh.dimension ?? '3d'
  if (dimension === '2d' || dimension === 'wedge') {
    const faceType = dimension === 'wedge' ? 'wedge' : 'empty'
    for (const face of ['front', 'back'] as const) {
      if (boundaries.some(b => b.name === face)) continue
      boundaries.push({
        name: face,
        patch_type: faceType,
        U_type: faceType,
        U_value: [0, 0, 0],
        p_type: faceType,
        p_value: 0,
        T_type: 'zeroGradient',
        T_value: input.physics.temperature ?? 300,
        k_type: faceType,
        k_value: 0,
        omega_type: faceType,
        omega_value: 0,
      })
    }
  }

  return {
    physics: mapPhysicsConfig(input.physics, input.run),
    mesh: mapMeshSettings(input.mesh, input.stlFileName),
    boundaries,
    function_objects: functionObjects,
    run: {
      clean_start: input.run?.cleanStart ?? true,
      vtk_all_times: false,
      run_check_mesh: true,
      gpu_executor: input.run?.gpuExecutor ?? 'none',
    },
  }
}
