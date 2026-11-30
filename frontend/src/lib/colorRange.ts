/**
 * Intervallo di colore di un campo scalare.
 *
 * Perche' non sempre min/max: in una simulazione RANS i valori estremi sono
 * quasi sempre celle singole (una cella di parete con p fuori scala, un
 * punto di ristagno) e appiattiscono tutto il resto su un colore solo. I
 * post-processori seri usano i percentili (ParaView 2-98% e' il default di
 * molti tutorial) e lo stesso facciamo qui: l'utente sceglie, il default
 * resta il range completo perche' e' quello che un file piccolo mostra
 * meglio (con pochi punti il 2-98% taglia troppo).
 */

export type RangeMode = 'full' | 'percentile'

/** Valori finiti del campo, ordinati. Usa una copia: non tocca l'input. */
function finiteSorted(values: Float32Array): number[] {
  const out: number[] = []
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]
    if (Number.isFinite(value)) out.push(value)
  }
  out.sort((a, b) => a - b)
  return out
}

export function valueRange(values: Float32Array): [number, number] {
  if (values.length === 0) return [0, 1]

  let low = Infinity
  let high = -Infinity

  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]
    if (!Number.isFinite(value)) continue
    if (value < low) low = value
    if (value > high) high = value
  }

  if (!Number.isFinite(low) || !Number.isFinite(high)) return [0, 1]

  return [low, high]
}

/**
 * Percentili `low`/`high` (frazioni tra 0 e 1, default 2% e 98%).
 * Con un numero molto piccolo di valori il percentile coincide con gli
 * estremi, quindi non serve un caso speciale: l'ordinamento e' la verita'.
 */
export function percentileRange(
  values: Float32Array,
  low = 0.02,
  high = 0.98,
): [number, number] {
  const sorted = finiteSorted(values)
  if (sorted.length === 0) return [0, 1]

  const last = sorted.length - 1
  const lowIndex = Math.min(last, Math.max(0, Math.floor(last * low)))
  const highIndex = Math.min(last, Math.max(0, Math.ceil(last * high)))

  return [sorted[lowIndex], sorted[Math.max(lowIndex, highIndex)]]
}

/** Range da usare per colorare: completo o 2-98%. */
export function colorRange(values: Float32Array, mode: RangeMode): [number, number] {
  return mode === 'percentile' ? percentileRange(values) : valueRange(values)
}

/** Posizione 0..1 di un valore nel range; 0.5 per un campo uniforme. */
export function normalize(value: number, range: [number, number]): number {
  const [low, high] = range
  if (high <= low) return 0.5
  return Math.min(1, Math.max(0, (value - low) / (high - low)))
}
