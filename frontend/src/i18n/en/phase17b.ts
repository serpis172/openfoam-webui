/** Traduzioni EN del 17° ciclo Fase B (accessibilità, materiali, stime aero). */
const phase17b: Record<string, string> = {
  'Elenco file': 'File list',
  'Scarica file': 'Download file',
  'Finestra di dialogo': 'Dialog',
  'Raffinamento volume: livello {level}': 'Volume refinement: level {level}',
  'Rimuovi fascia {n}': 'Remove band {n}',
  'Rimuovi box {n}': 'Remove box {n}',
  'Aria': 'Air',
  'Acqua': 'Water',
  'Olio': 'Oil',
  'fluid': 'Fluid',
  'Re = U·L/ν con U e L inseriti dall’utente, ν dal fluido selezionato (o inserita a mano).':
    'Re = U·L/ν with U and L entered by the user, ν from the selected fluid (or entered manually).',
  'Lastra piana parallela al flusso, gradiente di pressione nullo, superficie liscia.':
    'Flat plate parallel to the flow, zero pressure gradient, smooth surface.',
  'La prima cella per y+ usa la correlazione turbolenta Cf = 0.026/Re^(1/5): vale per strati limite turbolenti, non in regime laminare.':
    'The first cell for y+ uses the turbulent correlation Cf = 0.026/Re^(1/5): valid for turbulent boundary layers, not in laminar regime.',
  'Regime laminare: puoi usare il modello laminare e una prima cella grossolana. La stima di y+ non è applicabile: la parete è risolta, non c’è legge logaritmica.':
    'Laminar regime: you can use the laminar model and a coarse first cell. The y+ estimate does not apply: the wall is resolved, there is no logarithmic law.',
  'Regime di transizione: k-ω SST è la scelta più robusta; la transizione non è modellata e la stima di y+ è grossolana (la correlazione assume strato limite già turbolento).':
    'Transitional regime: k-ω SST is the most robust choice; transition is not modelled and the y+ estimate is coarse (the correlation assumes an already turbulent boundary layer).',
  'Regime turbolento: k-ω SST (o Spalart-Allmaras per aerodinamica esterna) e pareti con y+ basso richiedono una prima cella sottile.':
    'Turbulent regime: k-ω SST (or Spalart-Allmaras for external aerodynamics) and low-y+ walls require a thin first cell.',
}

export default phase17b
