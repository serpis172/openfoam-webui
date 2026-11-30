/**
 * Percorso di un file VTK -> indice di tempo.
 *
 * foamToVTK scrive `VTK/<case>_<time>/boundary/<patch>.vtp` e
 * `VTK/<case>_<time>/internal.vtu`: il tempo sta nel nome della cartella,
 * non in un attributo del file. Il viewer lo usa per ordinare i file (ultimo
 * istante per primo) e per raggruppare le patch lungo il tempo
 * (animazione).
 */

export function timeOf(path: string): number {
  const match = path.match(/VTK\/[^/]*_([-+0-9.eE]+)\//)
  return match ? Number(match[1]) || 0 : 0
}

/** Nome della patch dal path: `.../boundary/walls.vtp` -> `walls`. */
export function patchOf(path: string): string {
  const name = path.split('/').pop() ?? path
  return name.replace(/\.vt[upm]$/i, '')
}

/**
 * Gli istanti disponibili per una patch, in ordine crescente.
 * `paths` sono tutti i file VTK del caso.
 */
export function timesForPatch(paths: string[], patch: string): string[] {
  return paths
    .filter(path => patchOf(path) === patch)
    .sort((a, b) => timeOf(a) - timeOf(b))
}
