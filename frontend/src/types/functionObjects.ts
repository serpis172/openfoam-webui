export type FunctionObjectType = 'forces' | 'probes' | 'wallHeatFlux'

export interface FunctionObjectConfig {
  type: FunctionObjectType
  name: string
  patches: string[]
  fields: string[]
  rho: number
  origin: [number, number, number]
  probe_locations: [number, number, number][]
}