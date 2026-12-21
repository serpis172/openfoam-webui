/** Traduzioni inglesi — Fase 20: campi numerici, BC nel viewport, log meshing,
 * controllo servizi WebUI. */
const phase20: Record<string, string> = {
  // Geometria: decimali e reset campi
  "La rotazione avviene attorno al centro della geometria (gradi); lo spostamento è in metri. Massimo 3 decimali. L'originale resta in constant/triSurface/.original/.":
    'Rotation happens around the geometry centre (degrees); translation is in metres. Up to 3 decimals. The original stays in constant/triSurface/.original/.',

  // Dominio mesh: righe per asse e decimali
  'Min e Max per ogni asse, in metri (massimo 3 decimali, es. 2,435).':
    'Min and Max for each axis, in metres (up to 3 decimals, e.g. 2.435).',
  'Asse': 'Axis',
  'Min (m)': 'Min (m)',
  'Max (m)': 'Max (m)',
  '1 cella': '1 cell',
  '2D': '2D',

  // Viewport e boundary conditions
  'Patch: {name}': 'Patch: {name}',
  'Patch del caso': 'Case patches',
  'Passa il mouse su una patch per evidenziarla nel viewport; clic per impostarne la condizione.':
    'Hover a patch to highlight it in the viewport; click to set its condition.',
  'Non impostata': 'Not set',
  'Tipi e preset': 'Types and presets',
  'Pareti': 'Walls',

  // Meshing: log in diretta e worker
  'Log in diretta': 'Live log',
  'Worker non attivo: il job resta in coda. Avvia la WebUI con ./scripts/webui.sh start o controlla il container worker.':
    'Worker not running: the job stays queued. Start the WebUI with ./scripts/webui.sh start or check the worker container.',

  // Controllo servizi WebUI
  'Controllo servizi WebUI': 'WebUI service control',
  'Riavvia o arresta tutti i componenti (worker, Redis, API) senza perdere i dati. Solo gli amministratori.':
    'Restart or stop all components (worker, Redis, API) without losing data. Administrators only.',
  'Riavvia WebUI': 'Restart WebUI',
  'Arresta WebUI': 'Stop WebUI',
  'Da terminale: ./scripts/webui.sh start | stop | restart.':
    'From a terminal: ./scripts/webui.sh start | stop | restart.',
  'Riavvio della WebUI in corso: la pagina si riconnette da sola.':
    'WebUI restart in progress: the page reconnects by itself.',
  'Arresto della WebUI in corso: riavviala con ./scripts/webui.sh start.':
    'WebUI is stopping: start it again with ./scripts/webui.sh start.',
  'Arrestare la WebUI?': 'Stop the WebUI?',
  'Tutti i componenti vengono fermati. I dati restano salvati nei volumi Docker. Per riavviarla usa ./scripts/webui.sh start.':
    'All components are stopped. Data stays in the Docker volumes. Use ./scripts/webui.sh start to start it again.',
  'Arresta': 'Stop',
}

export default phase20
