import { create } from 'zustand'

interface UIState {
  theme: 'light' | 'dark'
  sidebarCollapsed: boolean
  commandPaletteOpen: boolean
  activePanel: string | null
  
  setTheme: (theme: 'light' | 'dark') => void
  toggleSidebar: () => void
  setCommandPalette: (open: boolean) => void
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

export const useUIStore = create<UIState>((set) => ({
  theme: initialTheme,
  sidebarCollapsed: false,
  commandPaletteOpen: false,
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
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setCommandPalette: (open) => set({ commandPaletteOpen: open }),
  setActivePanel: (panel) => set({ activePanel: panel }),
}))
