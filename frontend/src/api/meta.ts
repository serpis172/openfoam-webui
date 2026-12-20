import { get } from './client'

/** Contratto esposto da GET /api/meta: sorgente unica per solver, comandi
 *  terminale ed estensioni geometria ammesse. */
export interface MetaResponse {
  solvers: string[]
  terminal_commands: unknown[]
  geometry_extensions: string[]
}

export const metaApi = {
  get: () => get<MetaResponse>('/meta'),
}
