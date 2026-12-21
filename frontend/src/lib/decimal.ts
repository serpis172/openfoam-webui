/** Input numerici con al massimo 3 decimali (es. 2,435 o 2.435).
 * Accetta la virgola italiana e il punto: il valore salvato e' sempre un
 * numero, il testo mostrato usa pochi decimali puliti. */
export const MAX_DECIMALS = 3

export function normalizeDecimalInput(raw: string, maxDecimals = MAX_DECIMALS): string | null {
  const cleaned = raw.trim().replace(',', '.')
  if (cleaned === '' || cleaned === '-' || cleaned === '.' || cleaned === '-.') return cleaned
  if (!/^-?\d*(\.\d*)?$/.test(cleaned)) return null
  const [, fraction = ''] = cleaned.split('.')
  if (fraction.length > maxDecimals) return null
  return cleaned
}

export function parseDecimal(raw: string, maxDecimals = MAX_DECIMALS): number | null {
  const normalized = normalizeDecimalInput(raw, maxDecimals)
  if (normalized == null) return null
  if (['', '-', '.', '-.'].includes(normalized)) return null
  const value = Number(normalized)
  if (!Number.isFinite(value)) return null
  const factor = 10 ** maxDecimals
  return Math.round(value * factor) / factor
}

export function formatDecimal(value: number, maxDecimals = MAX_DECIMALS): string {
  if (!Number.isFinite(value)) return ''
  return String(Number(value.toFixed(maxDecimals)))
}
