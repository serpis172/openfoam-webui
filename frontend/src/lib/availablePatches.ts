import type { MeshSettings } from '@/types/mesh'
import type { BoundaryCondition, BCType } from '@/types/boundaryConditions'
import { getPatchRules, type PatchRules } from '@/api/meta'

function makeBc(type: BCType, overrides: Partial<BoundaryCondition> = {}): BoundaryCondition {
  return {
    id: `bc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: '',
    patchName: '',
    type,
    parameters: {},
    faceIds: [],
    color: '#60a5fa',
    valid: true,
    errors: [],
    ...overrides,
  }
}

/** Patch che il meshatore genera per questa configurazione. Le regole
 *  arrivano da GET /api/meta (`patch_rules`, unica fonte in
 *  backend/app/constants.py); il default locale copre l'avvio senza rete. */
export function availablePatches(
  mesh: MeshSettings,
  stlFileName?: string | null,
  rules: PatchRules = getPatchRules(),
): string[] {
  const patches = new Set<string>(rules.base)

  // Caso 2D: blockMesh aggiunge le due facce lungo z, che vanno dichiarate
  // `empty` (altrimenti il solver tratta il caso come 3D con una sola cella
  // di spessore).
  if (mesh.dimension === '2d' || mesh.dimension === 'wedge') {
    rules.two_d.forEach((p) => patches.add(p))
  }

  const stl = (stlFileName ?? '').trim()
  const isExternalCfMesh = mesh.meshType === 'cfMesh' && mesh.cfmeshDomain === 'external'

  if (!isExternalCfMesh && rules.stl_meshers.includes(mesh.meshType) && stl) {
    const stem = stl.replace(/\.[^.]+$/, '')
    if (stem) patches.add(stem)
  }

  return [...patches].sort()
}

/** BC predefinite per un progetto nuovo (P0-1). */
export function defaultBoundaryConditions(mesh: MeshSettings, stlFileName?: string | null): BoundaryCondition[] {
  const patches = availablePatches(mesh, stlFileName)
  const conds: BoundaryCondition[] = []

  if (patches.includes('inlet')) {
    conds.push(makeBc('velocityInlet', { name: 'Inlet', patchName: 'inlet', parameters: { velocity: [10, 0, 0] } }))
  }
  if (patches.includes('outlet')) {
    conds.push(makeBc('pressureOutlet', { name: 'Outlet', patchName: 'outlet', parameters: { pressure: 0 } }))
  }
  if (patches.includes('walls')) {
    conds.push(makeBc('wall', { name: 'Pareti', patchName: 'walls' }))
  }

  for (const p of patches) {
    if (p === 'inlet' || p === 'outlet' || p === 'walls') continue
    if (p === 'front' || p === 'back') {
      // 2D: facce empty; wedge: facce del settore assialsimmetrico
      const type: BCType = mesh.dimension === 'wedge' ? 'wedge' : 'empty'
      conds.push(makeBc(type, { name: p, patchName: p }))
      continue
    }
    conds.push(makeBc('wall', { name: p, patchName: p }))
  }

  return conds.map((c) => ({ ...c, valid: true, errors: [] }))
}