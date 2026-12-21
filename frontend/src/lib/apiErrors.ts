/** Codici errore stabili del backend (backend/app/errors.py) tradotti in IT/EN. */
export type ApiLang = 'it' | 'en'

export const ERROR_MESSAGES: Record<string, { it: string; en: string }> = {
  'auth.required': { it: 'Autenticazione richiesta', en: 'Authentication required' },
  'auth.disabled': { it: 'Account disattivato', en: 'Account disabled' },
  'auth.session_revoked': { it: 'Sessione non più valida: accedi di nuovo', en: 'Session is no longer valid: sign in again' },
  'auth.invalid_credentials': { it: 'Utente o password non corretti', en: 'Wrong username or password' },
  'auth.rate_limited': { it: 'Troppi tentativi di accesso: riprova tra qualche minuto.', en: 'Too many sign-in attempts: try again in a few minutes.' },
  'auth.not_configured': {
    it: 'Autenticazione non configurata nel backend.',
    en: 'Authentication is not configured in the backend.',
  },
  'admin.required': { it: 'Operazione riservata agli amministratori', en: 'Administrators only' },
  'csrf.blocked': { it: 'Richiesta cross-origin bloccata', en: 'Cross-origin request blocked' },
  'case.not_found': { it: 'Caso non trovato', en: 'Case not found' },
  'case.forbidden': { it: 'Accesso negato a questo caso', en: 'Access to this case is denied' },
  'case.forbidden_owner': { it: 'Solo il proprietario può eseguire questa operazione', en: 'Only the owner can do this' },
  'case.busy': { it: 'Caso occupato da un job in corso', en: 'Case is busy with a running job' },
  'case.exists': { it: 'Esiste già un caso con questo nome', en: 'A case with this name already exists' },
  'case.invalid_id': { it: 'Identificativo del caso non valido', en: 'Invalid case id' },
  'case.json.missing': { it: 'Metadati del caso mancanti', en: 'Case metadata is missing' },
  'case.max_reached': { it: 'Numero massimo di casi raggiunto', en: 'Maximum number of cases reached' },
  'config.invalid': { it: 'config.json non valido', en: 'Invalid config.json' },
  'config.missing': { it: 'Configurazione mancante', en: 'Configuration is missing' },
  'config.readonly': { it: 'config.json non può essere modificato qui', en: 'config.json cannot be changed here' },
  'template.invalid': { it: 'Template non valido', en: 'Invalid template' },
  'validation.error': { it: 'Dati non validi', en: 'Invalid data' },
  'file.not_found': { it: 'File non trovato', en: 'File not found' },
  'file.too_large': { it: 'File troppo grande', en: 'File is too large' },
  'file.invalid': { it: 'File non valido', en: 'Invalid file' },
  'file.invalid_path': { it: 'Percorso non valido', en: 'Invalid path' },
  'file.readonly': { it: 'File in sola lettura', en: 'File is read-only' },
  'file.unreadable': { it: 'File non leggibile', en: 'File cannot be read' },
  'storage.quota_exceeded': { it: 'Quota di archiviazione superata', en: 'Storage quota exceeded' },
  'path.invalid': { it: 'Percorso non valido', en: 'Invalid path' },
  'geometry.extension': { it: 'Estensione della geometria non consentita', en: 'Geometry extension is not allowed' },
  'geometry.invalid': { it: 'Geometria non valida', en: 'Invalid geometry' },
  'geometry.not_found': { it: 'Geometria non trovata', en: 'Geometry not found' },
  'job.forbidden': { it: 'Accesso negato a questo job', en: 'Access to this job is denied' },
  'job.rate_limited': { it: 'Troppi avvii di job: riprova tra poco', en: 'Too many job launches: try again shortly' },
  'run.not_found': { it: 'Run non trovata', en: 'Run not found' },
  'run.running': { it: 'Run ancora in corso', en: 'Run is still running' },
  'run.archive_missing': { it: 'Archivio della run non disponibile', en: 'Run archive is not available' },
  'run.archive_unreadable': { it: 'Archivio della run non leggibile', en: 'Run archive cannot be read' },
  'log.not_found': { it: 'Log non trovato', en: 'Log not found' },
  'forces.invalid_axis': { it: 'Asse non valido (ammessi x, y, z)', en: 'Invalid axis (allowed: x, y, z)' },
  'forces.invalid_reference': { it: 'Area e corda devono essere maggiori di zero', en: 'Area and chord must be greater than zero' },
  'results.not_found': { it: 'Risultati non trovati', en: 'Results not found' },
  'results.invalid': { it: 'Risultati non validi', en: 'Invalid results' },
  'export.not_found': { it: 'Esportazione non disponibile', en: 'Export is not available' },
  'terminal.disabled': { it: 'Terminale disabilitato', en: 'Terminal is disabled' },
  'terminal.forbidden': { it: 'Comando non consentito', en: 'Command is not allowed' },
  'user.exists': { it: 'Utente già esistente', en: 'User already exists' },
  'user.not_found': { it: 'Utente non trovato', en: 'User not found' },
  'system.control_unavailable': { it: 'Controllo servizi non disponibile: usa ./scripts/webui.sh', en: 'Service control unavailable: use ./scripts/webui.sh' },
  'system.control_failed': { it: 'Controllo servizi non riuscito', en: 'Service control failed' },
  error: { it: 'Errore del server', en: 'Server error' },
}

export function currentLang(): ApiLang {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('openfoam-lang') : null
    if (saved === 'en' || saved === 'it') return saved
  } catch { /* storage negato */ }
  return 'it'
}

export function translateErrorCode(code: string, lang: ApiLang = currentLang()): string | null {
  const entry = ERROR_MESSAGES[code]
  if (!entry) return null
  return entry[lang]
}
