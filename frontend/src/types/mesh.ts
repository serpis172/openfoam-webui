export type MeshType = 'blockMesh' | 'snappyHexMesh' | 'cfMesh'

/**
 * Solo cfMesh: cosa mescolare.
 *  - `internal`: il volume racchiuso dallo STL (l'interno di un condotto).
 *  - `external`: il fluido attorno all'oggetto. cfMesh mescola sempre il
 *    volume delimitato dalla superficie, quindi per l'esterno il backend
 *    costruisce un dominio box + oggetto in cavita'.
 */
export type CfmeshDomain = 'internal' | 'external'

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
  /** Solo cfMesh: dimensione minima di cella (minCellSize di meshDict).
   * `null` = derivata dal raffinamento di superficie, che e' il default
   * sicuro: chiedere celle piu' piccole di quelle di bordo fa fallire
   * cartesianMesh, e il backend la limita comunque. */
  minCellSize: number | null
  surfaceRefinement: number
  volumeRefinement: number
  boundaryLayers: number
  firstLayerThickness: number
  growthRatio: number
  processors: number
  /** Significato solo per cfMesh (vedi CfmeshDomain). */
  cfmeshDomain: CfmeshDomain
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
  /** Margini del dominio automatico, in lunghezze di riferimento della
   * geometria (vedi backend/app/domain_auto.py). Non finiscono nella
   * config OpenFOAM: sono input del calcolo del dominio. */
  domainUpstream: number
  domainDownstream: number
  domainLateral: number
  domainVertical: number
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
