import { get } from './client'

/** Regole delle patch disponibili, calcolate dal backend (app.constants) e
 *  servite da GET /api/meta: la UI non tiene una copia delle regole. */
export interface PatchRules {
  base: string[]
  two_d: string[]
  stl_meshers: string[]
}

/** Contratto esposto da GET /api/meta: sorgente unica per solver, comandi
 *  terminale, estensioni geometria e regole delle patch. */
export interface MetaResponse {
  solvers: string[]
  terminal_commands: unknown[]
  geometry_extensions: string[]
  patch_rules?: Partial<PatchRules>
}

const DEFAULT_PATCH_RULES: PatchRules = {
  base: ['inlet', 'outlet', 'walls'],
  two_d: ['front', 'back'],
  stl_meshers: ['snappyHexMesh', 'cfMesh'],
}

let cachedPatchRules: PatchRules = DEFAULT_PATCH_RULES

export function getPatchRules(): PatchRules {
  return cachedPatchRules
}

export function setPatchRules(rules?: Partial<PatchRules> | null): void {
  cachedPatchRules = {
    base: rules?.base?.length ? rules.base : DEFAULT_PATCH_RULES.base,
    two_d: rules?.two_d?.length ? rules.two_d : DEFAULT_PATCH_RULES.two_d,
    stl_meshers: rules?.stl_meshers?.length ? rules.stl_meshers : DEFAULT_PATCH_RULES.stl_meshers,
  }
}

export const metaApi = {
  get: async (): Promise<MetaResponse> => {
    const data = await get<MetaResponse>('/meta')
    setPatchRules(data.patch_rules)
    return data
  },
}
