import * as THREE from 'three'

/**
 * Palette dei campi, unica per tutti i viewer (patch, volumi, legenda).
 *
 * Bassa entalpia/pressione = menta, centro neutro, alto = salmone: la stessa
 * scala divario-percettivo usata dai temi chiari della UI, leggibile anche su
 * sfondo scuro e senza il "rosso = allarme" che falsa la lettura di un campo
 * puramente quantitativo.
 */

export const LOW_CSS = '#ccffdd'
export const MID_CSS = '#d9d9d9'
export const HIGH_CSS = '#ffaaaa'

const LOW = new THREE.Color(LOW_CSS)
const MID = new THREE.Color(MID_CSS)
const HIGH = new THREE.Color(HIGH_CSS)

export function colorFor(t: number, out: THREE.Color): void {
  if (t <= 0.5) out.copy(LOW).lerp(MID, t * 2)
  else out.copy(MID).lerp(HIGH, (t - 0.5) * 2)
}

/** Gradiente CSS della legenda: identico ai colori della scena. */
export const PALETTE_GRADIENT = `linear-gradient(to right, ${LOW_CSS}, ${MID_CSS}, ${HIGH_CSS})`

/** Colori per vertice (RGB 0..1) a partire dai valori scalari. */
export function vertexColors(values: Float32Array, range: [number, number]): Float32Array {
  const colors = new Float32Array(values.length * 3)
  const color = new THREE.Color()

  for (let i = 0; i < values.length; i += 1) {
    const t = normalizeValue(values[i], range)
    colorFor(t, color)
    colors[i * 3] = color.r
    colors[i * 3 + 1] = color.g
    colors[i * 3 + 2] = color.b
  }

  return colors
}

function normalizeValue(value: number, range: [number, number]): number {
  const [low, high] = range
  if (high <= low) return 0.5
  return Math.min(1, Math.max(0, (value - low) / (high - low)))
}
