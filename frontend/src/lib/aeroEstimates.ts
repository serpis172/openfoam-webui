/**
 * Stime aerodinamiche di primo livello (ROADMAP Fase 3.1, senza il CAD).
 *
 * Servono a rispondere a due domande che l'utente si trova davanti prima di
 * generare la mesh: che regime è questo caso, e quanto deve essere sottile
 * la prima cella per stare a un dato y+? Sono correlazioni da lastra piana
 * (Schlichting), quindi stime: l'ordine di grandezza è quello giusto, il
 * valore esatto va verificato sul caso reale.
 *
 * Limite voluto: la correlazione di attrito usata per y+ è quella dello
 * strato limite TURBOLENTO. In regime laminare non ha senso fisico (la
 * struttura dello strato limite è completamente diversa), quindi i campi
 * sulla prima cella restano `null` e la UI lo dice esplicitamente invece di
 * mostrare un numero plausibile ma sbagliato.
 */

export interface AeroInput {
  /** m/s, velocità di riferimento (di solito quella in ingresso) */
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
  /**
   * Prima altezza di cella per y+ = 1, in metri. `null` quando la
   * correlazione turbolenta non è applicabile (regime laminare).
   */
  firstLayerYPlus1: number | null
  /** Prima altezza di cella per y+ = 30 (pareti con wall function), in metri. */
  firstLayerYPlus30: number | null
  /** Velocità d'attrito stimata, m/s (`null` in laminare). */
  frictionVelocity: number | null
  /** True solo se la stima di y+ ha senso fisico per questo regime. */
  wallEstimateApplicable: boolean
  /** Suggerimento testuale (non applicato automaticamente). */
  advice: string
}

/**
 * Ipotesi dichiarate dalla stima. Mostrate in UI: senza queste, un numero
 * come "0.045 mm" sembra una proprietà del caso invece che il risultato di
 * una correlazione da lastra piana.
 */
export const AERO_ASSUMPTIONS: readonly string[] = [
  'Re = U·L/ν con U e L inseriti dall’utente, ν dal fluido selezionato (o inserita a mano).',
  'Lastra piana parallela al flusso, gradiente di pressione nullo, superficie liscia.',
  'La prima cella per y+ usa la correlazione turbolenta Cf = 0.026/Re^(1/5): vale per strati limite turbolenti, non in regime laminare.',
]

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

  const wallEstimateApplicable = regime !== 'laminar'

  // In laminare non calcolo affatto uTau: non è che il numero sia
  // "meno preciso", è proprio un'altra fisica (strato limite di
  // Blasius, nessuna legge logaritmica). Meglio `null` esplicito.
  let frictionVelocity: number | null = null
  let firstLayerYPlus1: number | null = null
  let firstLayerYPlus30: number | null = null

  if (wallEstimateApplicable) {
    // Cf da lastra piana turbolenta (Schlichting, 0.026/Re^(1/5)),
    // uTau = U*sqrt(Cf/2), y = y+ * nu / uTau.
    const skinFriction = 0.026 / Math.pow(reynolds, 0.2)
    frictionVelocity = velocity * Math.sqrt(skinFriction / 2)
    firstLayerYPlus1 = nu / frictionVelocity
    firstLayerYPlus30 = (30 * nu) / frictionVelocity
  }

  const advice =
    regime === 'laminar'
      ? 'Regime laminare: puoi usare il modello laminare e una prima cella grossolana. La stima di y+ non è applicabile: la parete è risolta, non c’è legge logaritmica.'
      : regime === 'transitional'
        ? 'Regime di transizione: k-ω SST è la scelta più robusta; la transizione non è modellata e la stima di y+ è grossolana (la correlazione assume strato limite già turbolento).'
        : 'Regime turbolento: k-ω SST (o Spalart-Allmaras per aerodinamica esterna) e pareti con y+ basso richiedono una prima cella sottile.'

  return {
    reynolds,
    regime,
    frictionVelocity,
    firstLayerYPlus1,
    firstLayerYPlus30,
    wallEstimateApplicable,
    advice,
  }
}
