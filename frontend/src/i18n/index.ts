import { useCallback } from 'react'
import { useUIStore, type Language } from '@/stores/uiStore'

export function translate(
  language: Language,
  key: string,
  vars?: Record<string, string | number>,
): string {
  let text = language === 'en' ? (EN[key] ?? key) : key
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.split(`{${name}}`).join(String(value))
    }
  }
  return text
}

export function useI18n() {
  const language = useUIStore((s) => s.language)
  const setLanguage = useUIStore((s) => s.setLanguage)
  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(language, key, vars),
    [language],
  )
  return { language, setLanguage, t }
}

/** Traduzioni inglesi delle stringhe della UI (Fase 4.6).
 *
 * La chiave e' il testo italiano: se manca una voce si mostra l'italiano,
 * cosi' una stringa nuova non lascia mai un buco o una chiave grezza.
 * Il test `i18n.test.ts` controlla che ogni `t('...')` usato nel codice
 * abbia la sua voce qui e che non restino voci orfane. */
export const EN: Record<string, string> = {
  // shell
  'Progetti': 'Projects',
  'Dashboard': 'Dashboard',
  'Versione {version}': 'Version {version}',
  'Espandi la barra laterale': 'Expand sidebar',
  'Comprimi la barra laterale': 'Collapse sidebar',
  'Cerca...': 'Search...',
  'Passa al tema chiaro': 'Switch to light theme',
  'Passa al tema scuro': 'Switch to dark theme',
  'Apri la documentazione': 'Open documentation',
  'Impostazioni': 'Settings',
  'Esci ({user})': 'Log out ({user})',
  'Lingua': 'Language',
  'Italiano': 'Italian',
  'English': 'English',
  'Lingua dell\'interfaccia': 'Interface language',

  // creazione progetto e template
  'Crea Nuovo Progetto': 'Create New Project',
  'Nome Progetto *': 'Project Name *',
  'Es: Aerodinamica Auto Sportiva': 'e.g. Sport Car Aerodynamics',
  'Descrizione': 'Description',
  'Descrivi brevemente l\'obiettivo della simulazione...': 'Briefly describe the simulation goal...',
  'Template': 'Template',
  'Flusso Interno': 'Internal Flow',
  'Tubazioni, valvole, scambiatori': 'Pipes, valves, heat exchangers',
  'Aerodinamica Esterna': 'External Aerodynamics',
  'Veicoli, edifici, profili alari': 'Vehicles, buildings, airfoils',
  'Flusso in Tubo': 'Pipe Flow',
  'Flusso sviluppato in condotti': 'Fully developed duct flow',
  'Scambio Termico': 'Heat Transfer',
  'Convezione con trasferimento di calore': 'Convection with heat transfer',
  'Flusso Transitorio': 'Transient Flow',
  'Simulazioni tempo-dipendenti': 'Time-dependent simulations',
  'Personalizzato': 'Custom',
  'Configurazione manuale completa': 'Full manual configuration',
  'Il template imposta solver, condizioni al contorno, mesh e parametri di run iniziali.': 'The template sets the initial solver, boundary conditions, mesh and run settings.',
  'Annulla': 'Cancel',
  'Crea Progetto': 'Create Project',
  'Progetto creato': 'Project created',
  '{name} è stato creato con successo.': '{name} was created.',
  'Errore': 'Error',

  // dashboard
  'Gestisci i tuoi progetti di simulazione CFD': 'Manage your CFD simulation projects',
  'Nuovo Progetto': 'New Project',
  'Cerca progetti...': 'Search projects...',
  'Filtri': 'Filters',
  'Mostra i filtri': 'Show filters',
  'Vista a griglia': 'Grid view',
  'Vista a elenco': 'List view',
  'Solver': 'Solver',
  'Tutti': 'All',
  'Stato': 'Status',
  'Mai eseguito': 'Never run',
  'Ha una run': 'Has a run',
  'Azzera filtri': 'Clear filters',
  'Impossibile caricare i progetti': 'Could not load projects',
  'Nessun progetto': 'No projects',
  'Nessun progetto corrisponde ai filtri. Prova ad azzerarli.': 'No project matches the filters. Try clearing them.',
  'Crea il tuo primo progetto di simulazione CFD per iniziare.': 'Create your first CFD simulation project to start.',
  'Riprova': 'Retry',
  'Precedente': 'Previous',
  'Successiva': 'Next',
  '{shown} di {total}': '{shown} of {total}',

  // impostazioni
  'Aspetto dell\'interfaccia e stato del server.': 'Interface look and server status.',
  'Tema': 'Theme',
  'La scelta viene salvata in questo browser e applicata al prossimo avvio.': 'The choice is saved in this browser and applied at the next start.',
  'Chiaro': 'Light',
  'Scuro': 'Dark',
  'Sistema': 'System',
  'Lettura dello stato…': 'Reading status…',
  'Applicazione': 'Application',
  'raggiungibile': 'reachable',
  'non raggiungibile': 'unreachable',
  'Autenticazione': 'Authentication',
  'API key richiesta': 'API key required',
  'nessuna API key': 'no API key',
  'Stato del server non disponibile.': 'Server status unavailable.',
  '{msg} — controlla che il backend sia avviato.': '{msg} — check that the backend is running.',
  'La scelta viene salvata in questo browser.': 'The choice is saved in this browser.',

  // login
  'Accedi': 'Sign in',
  'La sessione resta valida anche dopo un reload della pagina, finché non scade o non esci.': 'The session stays valid after a page reload until it expires or you log out.',
  'Utente': 'Username',
  'Accesso…': 'Signing in…',
  'Utente e password si configurano nel backend con AUTH_USERNAME e AUTH_PASSWORD (oppure AUTH_PASSWORD_HASH).': 'Username and password are set in the backend with AUTH_USERNAME and AUTH_PASSWORD (or AUTH_PASSWORD_HASH).',

  // workspace progetto
  'Geometria': 'Geometry',
  'Mesh': 'Mesh',
  'Fisica': 'Physics',
  'Condizioni al contorno': 'Boundary conditions',
  'Simulazione': 'Simulation',
  'Risultati': 'Results',
  'File': 'Files',
  'Caricamento progetto…': 'Loading project…',
  'Salvataggio…': 'Saving…',
  'Salvato': 'Saved',
  'Salvataggio non riuscito': 'Save failed',
  'Rinomina': 'Rename',
  'Rinomina non riuscita': 'Rename failed',
  'Passi del progetto': 'Project steps',
  'completato': 'done',
  'attenzione': 'attention',
  'in corso': 'in progress',
  'da fare': 'to do',
  'Ridimensiona pannello proprietà': 'Resize properties panel',

  // file
  'File del caso': 'Case files',
  'Ispeziona e modifica i dizionari OpenFOAM. Le modifiche manuali vengono sovrascritte se salvi di nuovo la configurazione da Mesh/Fisica.': 'Inspect and edit the OpenFOAM dictionaries. Manual edits are overwritten if you save the configuration again from Mesh/Physics.',
  'Filtra per nome…': 'Filter by name…',
  'Filtra file': 'Filter files',
  'Lettura…': 'Reading…',
  'Impossibile leggere l\'elenco file: {msg}': 'Could not read the file list: {msg}',
  'Nessun file. Salva la configurazione o genera la mesh.': 'No files. Save the configuration or generate the mesh.',
  'Mostra altri {n} file ({m} rimanenti)': 'Show {n} more files ({m} remaining)',
  'Modifiche non salvate': 'Unsaved changes',
  'Le modifiche a {name} vanno perse se apri un altro file.': 'Changes to {name} will be lost if you open another file.',
  'Scarta e apri': 'Discard and open',
  'Salva': 'Save',
  'Caricamento…': 'Loading…',
  'File salvato': 'File saved',
  'File non modificabile qui': 'File cannot be edited here',
  'File binario o troppo grande: scaricalo.': 'Binary or too large file: download it.',
  'Contenuto di {name}': 'Content of {name}',

  // simulazione
  'Imposta i parametri di esecuzione e monitora il solver.': 'Set the run parameters and monitor the solver.',
  'Aggiorna': 'Refresh',
  'Avvia': 'Start',
  'Simulazione avviata': 'Simulation started',
  'Impossibile avviare la simulazione': 'Could not start the simulation',
  'Nessun progetto selezionato': 'No project selected',

  // risultati
  'Campi, piani di taglio, linee di flusso e isosuperfici calcolati sul server.': 'Fields, slice planes, streamlines and isosurfaces computed on the server.',
  'Esporta': 'Export',
  'Screenshot PNG': 'PNG screenshot',
  'Report PDF (mesh, BC, Cd/Cl)': 'PDF report (mesh, BC, Cd/Cl)',
  'Residui (CSV)': 'Residuals (CSV)',
  'Scarica tutto (ZIP)': 'Download all (ZIP)',
  'Esportazione fallita': 'Export failed',
  'Nessun residuo da esportare': 'No residuals to export',
  'Screenshot non disponibile': 'Screenshot not available',
  'Confronta run': 'Compare runs',
  'Sovrappone residui e forze di due run archiviate: linea continua = run A, tratteggiata = run B.': 'Overlays residuals and forces of two archived runs: solid line = run A, dashed = run B.',
  'Servono almeno due run concluse per il confronto.': 'At least two completed runs are needed for the comparison.',
  'Run A': 'Run A',
  'Run B': 'Run B',
  'Scegli due run diverse.': 'Choose two different runs.',
  'Confronto in corso...': 'Comparing...',
  'Residui': 'Residuals',
  'Forze (modulo)': 'Forces (magnitude)',
  'iterazione': 'iteration',
  'tempo': 'time',
  'Campo e tempo': 'Field and time',
  'Tempo:': 'Time:',
  'Campo': 'Field',
  'Colormap': 'Colormap',
  'Range manuale': 'Manual range',
  'minimo': 'min',
  'massimo': 'max',
  'Livelli': 'Layers',
  'Superficie del dominio': 'Domain surface',
  'Opacità {value}%': 'Opacity {value}%',
  'Piano di taglio': 'Slice plane',
  'Clip (sezione del volume)': 'Clip (volume section)',
  'Inverti lato': 'Invert side',
  'Linee di flusso': 'Streamlines',
  'Semi: {x}×{y}': 'Seeds: {x}×{y}',
  'Isosuperficie': 'Isosurface',
  'Valore di {field}: {value}': 'Value of {field}: {value}',
  'Asse della normale': 'Normal axis',
  'Posizione del piano': 'Plane position',
  'Posizione del clip': 'Clip position',
  'Nessun risultato disponibile. Esegui una simulazione dal passo «Simulazione»: al termine il solver esporta i campi in VTK e compaiono qui.': 'No results available. Run a simulation from the "Simulation" step: at the end the solver exports the fields to VTK and they appear here.',

  // fisica
  'Configura la fisica della simulazione': 'Configure the simulation physics',
}
