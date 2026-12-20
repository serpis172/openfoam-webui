/** Etichette leggibili dei campi risultati (chiavi i18n). Il nome tecnico
 * del campo resta quello del server; la UI mostra un nome chiaro. */
const FIELD_LABELS: Record<string, string> = {
  p: 'Pressione statica (p)',
  p_total: 'Pressione totale (p tot)',
  U: 'Velocità (U)',
  vorticity: 'Vorticità',
  k: 'Energia cinetica turbolenta (k)',
  omega: 'Dissipazione specifica (omega)',
  epsilon: 'Dissipazione (epsilon)',
  T: 'Temperatura (T)',
  nut: 'Viscosità turbolenta (nut)',
  alphat: 'Diffusività termica turbolenta (alphat)',
  wallHeatFlux: 'Flusso termico parete',
  wall_heat_flux: 'Flusso termico parete',
  'alpha.water': "Frazione d'acqua (alpha.water)",
  p_rgh: 'Pressione modificata (p_rgh)',
}

export function fieldLabel(name: string, translate: (key: string) => string): string {
  const key = FIELD_LABELS[name]
  return key ? translate(key) : name
}
