// @vitest-environment jsdom
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { EN, translate } from '@/i18n'

const SRC = path.resolve(__dirname, '..')

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue
      out.push(...sourceFiles(full))
    } else if (/\.(ts|tsx)$/.test(entry.name) && !full.endsWith(path.join('i18n', 'index.ts'))) {
      out.push(full)
    }
  }
  return out
}

function usedKeys(): { key: string; file: string }[] {
  const keys: { key: string; file: string }[] = []
  const pattern = /\bt\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g
  for (const file of sourceFiles(SRC)) {
    const text = fs.readFileSync(file, 'utf8')
    let match
    while ((match = pattern.exec(text)) !== null) {
      const raw = match[1] ?? match[2]
      keys.push({ key: raw.replace(/\\(['"\\])/g, '$1'), file: path.relative(SRC, file) })
    }
  }
  return keys
}

describe('i18n', () => {
  it('ogni stringa t(...) usata nel codice ha una traduzione inglese', () => {
    const missing = usedKeys().filter(({ key }) => !(key in EN))
    expect(missing, `Chiavi senza traduzione EN: ${JSON.stringify(missing)}`).toEqual([])
  })

  it('nessuna traduzione inglese e\u2019 vuota', () => {
    const empty = Object.entries(EN).filter(([, value]) => !value.trim())
    expect(empty).toEqual([])
  })

  it('traduce e interpola i parametri, con fallback all\u2019italiano', () => {
    expect(translate('it', 'Progetti')).toBe('Progetti')
    expect(translate('en', 'Progetti')).toBe('Projects')
    expect(translate('en', 'Versione {version}', { version: '5.1.0' })).toBe('Version 5.1.0')
    expect(translate('en', 'stringa sconosciuta')).toBe('stringa sconosciuta')
  })

  it('cambia lingua nello store e aggiorna <html lang>', async () => {
    const { useUIStore } = await import('@/stores/uiStore')
    useUIStore.getState().setLanguage('en')
    expect(useUIStore.getState().language).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    useUIStore.getState().setLanguage('it')
    expect(document.documentElement.lang).toBe('it')
  })
})
