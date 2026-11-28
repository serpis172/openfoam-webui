/**
 * Stime aerodinamiche di primo livello (ROADMAP Fase 3.1, senza il CAD).
 *
 * Servono a rispondere a due domande che l'utente si trova davanti prima di
 * generare la mesh: che regime è questo caso, e quanto deve essere sottile
 * la prima cella per stare a un dato y+? Sono correlazioni da lastra piana
 * (Schlichting), quindi stime: l'ordine di grandezza è quello giusto, il
 * valore esatto va verificato sul caso reale.
 */

export interface AeroInput {
  /** m/s */
  velocity: number
  /** m, lunghezza di riferimento (corda, diametro, lunghezza dominio) */
  length: number
  /** m²/s, viscosità cinematica */
  nu: number
}

export type FlowRegime = 'laminar' | 'transitional' | 'turbulent'

export interface AeroEstimate {
  reynolds: number
  regime: FlowRegime
  /** Prima altezza di cella per y+ = 1, in metri. */
  firstLayerYPlus1: number
  /** Prima altezza di cella per y+ = 30 (pareti con wall function), in metri. */
  firstLayerYPlus30: number
  /** Velocità d'attrito stimata, m/s. */
  frictionVelocity: number
  /** Suggerimento testuale (non applicato automaticamente). */
  advice: string
}

const LAMINAR_LIMIT = 2300
const TURBULENT_LIMIT = 1e5

export function estimateAero({ velocity, length, nu }: AeroInput): AeroEstimate | null {
  // Un caso con questi valori non ha una stima sensata: meglio nulla che
  // un numero inventato (0/0 = NaN finirebbe dritto nella UI).
  if (!(velocity > 0) || !(length > 0) || !(nu > 0)) {
    return null
  }

  const reynolds = (velocity * length) / nu
  const regime: FlowRegime =
    reynolds < LAMINAR_LIMIT
      ? 'laminar'
      : reynolds < TURBULENT_LIMIT
        ? 'transitional'
        : 'turbulent'

  // Cf da lastra piana turbolenta (Schlichting, 0.026/Re^(1/5)), uTau =
  // U*sqrt(Cf/2), y = y+ * nu / uTau.
  const skinFriction = 0.026 / Math.pow(reynolds, 0.2)
  const frictionVelocity = velocity * Math.sqrt(skinFriction / 2)

  const advice =
    regime === 'laminar'
      ? 'Regime laminare: puoi usare il modello laminare e una prima cella grossolana.'
      : regime === 'transitional'
        ? 'Regime di transizione: k-ω SST è la scelta più robusta; la transizione non è modellata.'
        : 'Regime turbolento: k-ω SST (o Spalart-Allmaras per aerodinamica esterna) e pareti con y+ basso richiedono una prima cella sottile.'

  return {
    reynolds,
    regime,
    frictionVelocity,
    firstLayerYPlus1: nu / frictionVelocity,
    firstLayerYPlus30: (30 * nu) / frictionVelocity,
    advice,
  }
}
