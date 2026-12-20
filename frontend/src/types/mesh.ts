export type MeshType = 'blockMesh' | 'snappyHexMesh' | 'cfMesh'
export type DomainShape = 'box' | 'cylinder' | 'duct_circular_inlet'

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
  /** Forma del dominio per blockMesh (solo 3D tranne box). */
  domainShape?: DomainShape
  /** "2d" = un solo strato di celle lungo z con i patch `front`/`back` di
   * tipo empty (solo blockMesh); "3d" = caso tridimensionale normale. */
  dimension?: '2d' | '3d' | 'wedge'
  /** Solo cfMesh: "internal" mescola il volume racchiuso dallo STL,
   * "external" il fluido attorno all'oggetto (il backend costruisce il
   * dominio box + oggetto in cavita'). */
  cfmeshDomain?: 'internal' | 'external'
  globalSize: number
  surfaceRefinement: number
  volumeRefinement: number
  boundaryLayers: number
  firstLayerThickness: number
  growthRatio: number
  processors: number
  /** Punto in cui snappyHexMesh pianta il seme del fluido: deve stare
   * dentro il dominio e FUORI dalla geometria (altrimenti 0 celle). */
  locationInMesh: [number, number, number]
  domainMin: [number, number, number]
  domainMax: [number, number, number]
  cells: [number, number, number]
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