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
  'case.forbidden': { it: 'Accesso negato a questo caso', en: 'Access to this case is denied' },
  'case.forbidden_owner': { it: 'Solo il proprietario può eseguire questa operazione', en: 'Only the owner can do this' },
  'case.not_found': { it: 'Caso non trovato', en: 'Case not found' },
  'job.forbidden': { it: 'Accesso negato a questo job', en: 'Access to this job is denied' },
  'file.not_found': { it: 'File non trovato', en: 'File not found' },
  'file.too_large': { it: 'File troppo grande', en: 'File is too large' },
  'storage.quota_exceeded': { it: 'Quota di archiviazione superata', en: 'Storage quota exceeded' },
  'csrf.blocked': { it: 'Richiesta cross-origin bloccata', en: 'Cross-origin request blocked' },
  'config.invalid': { it: 'config.json non valido', en: 'Invalid config.json' },
  'user.exists': { it: 'Utente già esistente', en: 'User already exists' },
  'user.not_found': { it: 'Utente non trovato', en: 'User not found' },
  'validation.error': { it: 'Dati non validi', en: 'Invalid data' },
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
