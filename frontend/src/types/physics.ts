export type AnalysisType = 'steady' | 'transient'
export type Compressibility = 'incompressible' | 'compressible'
export type ThermalMode = 'isothermal' | 'heatTransfer'
export type TurbulenceModel = 'laminar' | 'kEpsilon' | 'kOmegaSST' | 'SpalartAllmaras' | 'LES' | 'DES'

export interface PhysicsConfig {
  analysisType: AnalysisType
  compressibility: Compressibility
  thermal: ThermalMode
  turbulenceModel: TurbulenceModel
  solver: string
  materialId: string
  /** true: solver interFoam con interfaccia libera (VOF). */
  multiphase?: boolean
  /** Proprietà della seconda fase (usate solo con interFoam). */
  rho2?: number
  nu2?: number
  surfaceTension?: number
  initialAlpha?: number
  gravity?: [number, number, number]
  /** Kelvin. Rilevante solo quando thermal === 'heatTransfer'. */
  temperature?: number
  /**
   * Sovrapressione rispetto a 1 atm, in Pa (0 = ambiente).
   * Nei casi comprimibili il backend scrive la pressione assoluta
   * `pressure + 101325` in 0/p e 0/p_rgh, perché i solver della famiglia
   * rho e buoyant ne ricavano la densità; negli incomprimibili il valore
   * è usato com'è come pressione cinematica (p/ρ).
   */
  pressure?: number
  referenceValues?: {
    velocity: number
    length: number
    density: number
    viscosity: number
  }
}

export interface Material {
  id: string
  name: string
  type: 'fluid' | 'solid'
  density: number
  viscosity?: number
  kinematicViscosity?: number
  thermalConductivity?: number
  specificHeat?: number
  equationOfState?: string
}