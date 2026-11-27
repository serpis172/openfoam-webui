export type MeshType = 'blockMesh' | 'snappyHexMesh' | 'cfMesh'

export interface RefinementDistance {
  distance: number
  level: number
}

export interface RefinementBox {
  name: string
  min: [number, number, number]
  max: [number, number, number]
  level: number
}

export interface MeshSettings {
  meshType: MeshType
  globalSize: number
  surfaceRefinement: number
  volumeRefinement: number
  boundaryLayers: number
  firstLayerThickness: number
  growthRatio: number
  processors: number
  domainMin: [number, number, number]
  domainMax: [number, number, number]
  cells: [number, number, number]
  /** Punto nel fluido usato da snappyHexMesh per capire cosa e' dentro
   * e cosa e' fuori dalla geometria. Deve stare nel dominio e fuori dal
   * solido: il default (0,0,0) cade quasi sempre dentro la geometria e
   * produce una mesh a 0 celle. */
  locationInMesh: [number, number, number]
  // fasce di raffinamento a distanza crescente dalla geometria (fine
  // vicino, via via più grossolano) + regioni indipendenti (es. scia)
  refinementDistances: RefinementDistance[]
  refinementBoxes: RefinementBox[]
}

export interface MeshQuality {
  cells: number
  points: number
  faces: number
  maxSkewness: number
  maxNonOrthogonality: number
  maxAspectRatio: number
  minYPlus?: number
  maxYPlus?: number
  estimatedMemory: string
  estimatedRuntime: string
}

export type MeshStatus = 'not_generated' | 'generating' | 'ready' | 'error'
