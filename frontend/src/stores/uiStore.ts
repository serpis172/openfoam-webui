import { create } from 'zustand'

export type Language = 'it' | 'en'

export const LANGUAGE_STORAGE_KEY = 'openfoam-lang'

function readInitialLanguage(): Language {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY)
    if (saved === 'it' || saved === 'en') return saved
  } catch {
    // localStorage negato: italiano di default
  }
  return 'it'
}

interface UIState {
  theme: 'light' | 'dark'
  language: Language
  sidebarCollapsed: boolean
  commandPaletteOpen: boolean
  createProjectOpen: boolean
  activePanel: string | null
  
  setTheme: (theme: 'light' | 'dark') => void
  setLanguage: (language: Language) => void
  toggleSidebar: () => void
  setCommandPalette: (open: boolean) => void
  setCreateProjectOpen: (open: boolean) => void
  setActivePanel: (panel: string | null) => void
}

/** Chiave condivisa con lo script inline in index.html: deve restare uguale,
 * altrimenti il primo render usa un tema e lo store un altro. */
export const THEME_STORAGE_KEY = 'openfoam-theme'

function readInitialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === 'light' || saved === 'dark') return saved
  } catch {
    // localStorage negato (modalità privata o policy): usa il sistema
  }
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

// applica subito la classe: senza questo lo store diceva 'dark' ma il
// documento restava chiaro, e il primo clic sul toggle non cambiava nulla.
const initialTheme = readInitialTheme()
document.documentElement.classList.toggle('dark', initialTheme === 'dark')

const initialLanguage = readInitialLanguage()
document.documentElement.lang = initialLanguage

export const useUIStore = create<UIState>((set) => ({
  theme: initialTheme,
  language: initialLanguage,
  sidebarCollapsed: false,
  commandPaletteOpen: false,
  createProjectOpen: false,
  activePanel: null,
  
  setTheme: (theme) => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // preferenza non salvabile: il tema cambia comunque per questa sessione
    }
    set({ theme })
  },
  setLanguage: (language) => {
    document.documentElement.lang = language
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
    } catch {
      // preferenza non salvabile: la lingua cambia comunque per questa sessione
    }
    set({ language })
  },
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setCommandPalette: (open) => set({ commandPaletteOpen: open }),
  setCreateProjectOpen: (open) => set({ createProjectOpen: open }),
  setActivePanel: (panel) => set({ activePanel: panel }),
}))
