import { useCallback } from 'react'
import { useUIStore, type Language } from '@/stores/uiStore'
import common from './en/common'
import dashboard from './en/dashboard'
import mesh from './en/mesh'
import project from './en/project'
import results from './en/results'
import settings from './en/settings'
import simulation from './en/simulation'
import phase17b from './en/phase17b'
import phase18 from './en/phase18'
import phase19 from './en/phase19'
import phase20 from './en/phase20'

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

/** Traduzioni inglesi della UI (Fase 4.6, divisa in moduli nella Fase C1).
 *
 * La chiave e' il testo italiano: se manca una voce si mostra l'italiano.
 * Il test `i18n.test.ts` controlla che ogni `t('...')` usato nel codice
 * abbia la sua voce qui e che non restino voci orfane. */
export const EN: Record<string, string> = {
  ...common,
  ...dashboard,
  ...project,
  ...mesh,
  ...simulation,
  ...results,
  ...settings,
  ...phase17b,
  ...phase18,
  ...phase19,
  ...phase20,
}
