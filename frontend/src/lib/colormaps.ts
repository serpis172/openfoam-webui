export type ColormapName = 'turbo' | 'viridis' | 'coolwarm' | 'greys' | 'ofweb'

type Stop = [number, number, number]

const MAPS: Record<ColormapName, Stop[]> = {
  turbo: [[48, 18, 59], [70, 107, 227], [41, 188, 232], [62, 242, 140], [186, 242, 55], [250, 186, 57], [225, 90, 24], [122, 4, 3]],
  viridis: [[68, 1, 84], [70, 50, 127], [54, 92, 141], [39, 127, 142], [31, 161, 135], [74, 193, 109], [159, 218, 58], [253, 231, 37]],
  coolwarm: [[59, 76, 192], [124, 159, 249], [192, 212, 245], [242, 203, 183], [238, 134, 105], [180, 4, 38]],
  greys: [[20, 20, 28], [90, 90, 110], [170, 170, 180], [245, 245, 245]],
  // palette dell'app: dal verde chiaro (OK) al rosso chiaro (errore)
  ofweb: [[204, 255, 221], [170, 220, 200], [190, 170, 190], [255, 170, 170]],
}

export const COLORMAP_NAMES = Object.keys(MAPS) as ColormapName[]

/** Colore RGB (0-1) per t in [0,1] con interpolazione lineare fra gli stop. */
export function sampleColormap(name: ColormapName, t: number, out: [number, number, number] = [0, 0, 0]) {
  const stops = MAPS[name]
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(x))
  const f = x - i
  for (let c = 0; c < 3; c++) out[c] = (stops[i][c] + (stops[i + 1][c] - stops[i][c]) * f) / 255
  return out
}

export function colormapGradientCss(name: ColormapName): string {
  const stops = MAPS[name].map(([r, g, b], i, a) => `rgb(${r},${g},${b}) ${(i / (a.length - 1)) * 100}%`)
  return `linear-gradient(to right, ${stops.join(', ')})`
}

/** Riempie un array colori (RGB float) da valori scalari e range. */
export function applyColormap(values: Float32Array, min: number, max: number, name: ColormapName): Float32Array {
  const out = new Float32Array(values.length * 3)
  const span = max - min || 1
  const tmp: [number, number, number] = [0, 0, 0]
  for (let i = 0; i < values.length; i++) {
    sampleColormap(name, (values[i] - min) / span, tmp)
    out[i * 3] = tmp[0]; out[i * 3 + 1] = tmp[1]; out[i * 3 + 2] = tmp[2]
  }
  return out
}
