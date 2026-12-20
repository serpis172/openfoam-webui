/** Messaggio breve (chiave i18n) che descrive cosa sta facendo il job. */
const STEP_MESSAGES: Record<string, string> = {
  blockMesh: 'Disegniamo la griglia di calcolo.',
  cartesianMesh: 'Riempiamo il dominio di celle.',
  snappyHexMesh: "Ritagliamo la mesh attorno all'oggetto.",
  changeDictionary: 'Sistemiamo le zone del dominio.',
  checkMesh: 'Controlliamo la qualità della mesh.',
  foamToVTK: "Prepariamo l'anteprima 3D.",
  setFields: 'Inizializziamo i fluidi nel dominio.',
  decomposePar: 'Dividiamo il lavoro tra i processori.',
  reconstructPar: 'Riuniamo i risultati dei processori.',
}

const MESH_STAGES: Record<string, [number, number, number]> = {
  blockMesh: [5, 30, 10],
  cartesianMesh: [5, 45, 25],
  snappyHexMesh: [20, 75, 60],
  changeDictionary: [45, 50, 3],
  checkMesh: [75, 90, 8],
  foamToVTK: [90, 96, 12],
}

function creep(elapsed: number, start: number, end: number, estimated: number): number {
  const fraction = Math.min(0.92, 1 - Math.exp(-Math.max(0, elapsed) / Math.max(estimated, 0.1)))
  return start + (end - start) * fraction
}

/** Stima locale usata solo se il backend non fornisce ancora `progress`. */
export function fallbackProgress(
  kind: string,
  status: string,
  step: string | null | undefined,
  elapsed: number | null,
): number {
  const state = (status || '').toLowerCase()
  if (state === 'success' || state === 'completed') return 100
  if (state === 'failure' || state === 'failed' || state === 'revoked' || state === 'cancelled') return 0
  if (state === 'pending' || state === 'queued' || state === '') return 0
  const seconds = elapsed ?? 0
  if (state === 'preparing') return Math.round(creep(seconds, 0, 5, 4))
  if (kind === 'mesh') {
    if (step && MESH_STAGES[step]) {
      const [start, end, estimated] = MESH_STAGES[step]
      return Math.round(creep(seconds, start, end, estimated))
    }
    return state === 'postprocessing' ? 97 : state === 'meshing' ? Math.round(creep(seconds, 2, 6, 3)) : 3
  }
  if (step && MESH_STAGES[step]) {
    const [start, end, estimated] = MESH_STAGES[step]
    return Math.round(creep(seconds, start * 0.15, end * 0.15, estimated))
  }
  if (step === 'setFields' || step === 'changeDictionary' || step === 'decomposePar') return 14
  if (step === 'reconstructPar') return 92
  if (step === 'foamToVTK') return 95
  if (state === 'postprocessing') return 98
  if (state === 'meshing') return 10
  return Math.round(creep(seconds, 15, 90, 120))
}

export function progressMessageKey(kind: string, status: string, step?: string | null): string {
  const state = (status || '').toLowerCase()
  if (state === 'pending' || state === 'queued') {
    return "In coda: il job parte appena c'è un posto libero."
  }
  if (step && STEP_MESSAGES[step]) {
    return STEP_MESSAGES[step]
  }
  if (step && kind === 'run' && !['blockMesh', 'cartesianMesh', 'snappyHexMesh', 'checkMesh'].includes(step)) {
    return 'Il solver {step} calcola il flusso.'
  }
  if (state === 'preparing') return 'Prepariamo il caso per OpenFOAM.'
  if (state === 'meshing') return "Costruiamo la mesh attorno all'oggetto."
  if (state === 'postprocessing') return 'Raccogliamo risultati e immagini.'
  if (kind === 'run') return 'Il solver calcola il flusso, iterazione dopo iterazione.'
  return 'Lavoro in corso…'
}
