import type { MeshSettings } from '@/types/mesh'
import type { BoundaryCondition } from '@/types/boundaryConditions'

/**
 * Quali patch produce davvero il mesher scelto.
 *
 * Il backend rifiuta (422) una config in cui una boundary condition punta a
 * una patch che il mesher non crea, e rifiuta anche una patch della mesh
 * senza boundary condition. Tenere la lista nel frontend non e' una
 * duplicazione gratuita: la UI deve poter mostrare e correggere la stessa
 * cosa prima del salvataggio, senza un giro sul server per scoprire che la
 * geometria ha cambiato i nomi delle patch.
 *
 *  - blockMesh: le tre patch hardcoded in blockMeshDict.
 *  - snappyHexMesh: le tre + il patch della geometria (nome dal file STL).
 *  - cfMesh interno: le tre + il patch della geometria.
 *  - cfMesh esterno: il box del dominio diventa inlet/outlet e l'oggetto
 *    diventa `walls` (app/cfmesh_domain.py), quindi nessuna patch col nome
 *    del file STL esiste.
 */
export function patchesForMesh(mesh: MeshSettings, stlFileName: string | null): string[] {
  const patches = ['inlet', 'outlet', 'walls']

  if (mesh.meshType === 'blockMesh' || !stlFileName) {
    return patches
  }

  if (mesh.meshType === 'cfMesh' && mesh.cfmeshDomain === 'external') {
    return patches
  }

  const stem = stlFileName.replace(/\.[^.]+$/, '')
  return [...patches, stem]
}

const DEFAULT_BC_BY_PATCH: Record<
  string,
  Pick<BoundaryCondition, 'type' | 'parameters' | 'color'>
> = {
  inlet: { type: 'velocityInlet', parameters: { velocity: [10, 0, 0] }, color: '#60a5fa' },
  outlet: { type: 'pressureOutlet', parameters: { pressure: 0 }, color: '#34d399' },
  walls: { type: 'wall', parameters: {}, color: '#f59e0b' },
}

const DEFAULT_GEOMETRY_BC: Pick<BoundaryCondition, 'type' | 'parameters' | 'color'> = {
  type: 'noSlipWall',
  parameters: {},
  color: '#a78bfa',
}

/**
 * Allinea le boundary condition alle patch che il mesher produrra': toglie
 * quelle che non esistono piu' (es. il patch col nome dello STL dopo essere
 * passati a cfMesh esterno) e aggiunge quelle mancanti con un default
 * sensato. Le condition gia' configurate dall'utente mantengono i loro
 * parametri: qui si cambia solo l'insieme delle patch, non i valori.
 */
export function reconcileBoundaries(
  mesh: MeshSettings,
  stlFileName: string | null,
  current: BoundaryCondition[],
): BoundaryCondition[] {
  const available = patchesForMesh(mesh, stlFileName)
  const byPatch = new Map<string, BoundaryCondition>()

  for (const bc of current) {
    if (available.includes(bc.patchName) && !byPatch.has(bc.patchName)) {
      byPatch.set(bc.patchName, bc)
    }
  }

  return available.map(patchName => {
    const existing = byPatch.get(patchName)
    if (existing) return existing

    const template = DEFAULT_BC_BY_PATCH[patchName] ?? DEFAULT_GEOMETRY_BC

    return {
      id: `bc_${patchName}`,
      name: patchName,
      patchName,
      type: template.type,
      parameters: { ...template.parameters },
      faceIds: [],
      color: template.color,
      valid: true,
      errors: [],
    }
  })
}
