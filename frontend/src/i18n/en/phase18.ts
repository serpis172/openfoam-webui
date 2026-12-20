/** Traduzioni inglesi — navigazione fasi, progressi job, header e scala geometria. */
const phase18: Record<string, string> = {
  // Navigazione tra le fasi del progetto
  'Fase precedente: {label}': 'Previous step: {label}',
  'Fase successiva: {label}': 'Next step: {label}',
  'Fase {current} di {total}': 'Step {current} of {total}',

  // Header: job in esecuzione
  'Job in esecuzione': 'Running jobs',
  'Ferma job': 'Stop job',
  'Ferma job: {name}': 'Stop job: {name}',

  // Header: risorse
  'CPU: {percent} · {temp}': 'CPU: {percent} · {temp}',
  'CPU: {percent}': 'CPU: {percent}',
  'RAM: {percent} · {used} / {total}': 'RAM: {percent} · {used} / {total}',
  'RAM: {percent}': 'RAM: {percent}',
  'GPU: {percent} · {temp}': 'GPU: {percent} · {temp}',
  'GPU: {percent}': 'GPU: {percent}',

  // Barra di avanzamento
  'Avanzamento': 'Progress',
  'Tempo trascorso: {time}': 'Elapsed time: {time}',
  'Tempo rimasto (stima): ~{time}': 'Time left (estimate): ~{time}',
  'Tempo rimasto: calcolo…': 'Time left: calculating…',
  'Fase: {step}': 'Step: {step}',
  "In coda: il job parte appena c'è un posto libero.": 'Queued: the job starts as soon as a slot is free.',
  'Prepariamo il caso per OpenFOAM.': 'Preparing the case for OpenFOAM.',
  'Disegniamo la griglia di calcolo.': 'Drawing the computational grid.',
  "Ritagliamo la mesh attorno all'oggetto.": 'Cutting the mesh around the object.',
  'Riempiamo il dominio di celle.': 'Filling the domain with cells.',
  'Sistemiamo le zone del dominio.': 'Adjusting the domain zones.',
  'Controlliamo la qualità della mesh.': 'Checking mesh quality.',
  "Prepariamo l'anteprima 3D.": 'Preparing the 3D preview.',
  'Dividiamo il lavoro tra i processori.': 'Splitting the work across processors.',
  'Riuniamo i risultati dei processori.': 'Gathering processor results.',
  'Inizializziamo i fluidi nel dominio.': 'Initialising the fluids in the domain.',
  'Il solver {step} calcola il flusso.': 'Solver {step} is computing the flow.',
  'Il solver calcola il flusso, iterazione dopo iterazione.': 'The solver computes the flow, iteration after iteration.',
  'Raccogliamo risultati e immagini.': 'Collecting results and images.',
  "Costruiamo la mesh attorno all'oggetto.": 'Building the mesh around the object.',
  'Lavoro in corso…': 'Work in progress…',
  'Simulazione in corso': 'Simulation in progress',
  'Generazione mesh': 'Mesh generation',

  // Scala geometria
  'Scala geometria': 'Scale geometry',
  "Moltiplica le coordinate dell'STL. L'originale resta in constant/triSurface/.original/.":
    'Multiplies the STL coordinates. The original stays in constant/triSurface/.original/.',
  'Carica un file STL per cambiarne la scala.': 'Load an STL file to change its scale.',
  'Fattore di scala': 'Scale factor',
  'Dimensione attuale: {size} m': 'Current size: {size} m',
  'Applica scala': 'Apply scale',
  'Scala applicata': 'Scale applied',
  'Scala non applicata': 'Scale not applied',
  'Nuova dimensione: {size} m': 'New size: {size} m',
  'Fattore {factor}': 'Factor {factor}',
}

export default phase18
