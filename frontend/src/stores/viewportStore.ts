import { create } from 'zustand'
import type { GeometryStats, GeometryValidation } from '@/types/geometry'

/** Punto o regione scelta dall'utente nel viewport 3D, con un nome suo.
 * Serve alle sonde, ai box di raffinamento e alle note: un click senza nome
 * era un'informazione persa. */
export interface NamedSelection {
  id: string
  name: string
  point: [number, number, number]
  createdAt: number
}

/** Stato condiviso fra il viewport centrale e i pannelli laterali. */
interface ViewportState {
  selections: NamedSelection[]
  addSelection: (point: [number, number, number], name?: string) => void
  renameSelection: (id: string, name: string) => void
  removeSelection: (id: string) => void
  clearSelections: () => void
  wireframe: boolean
  showDomain: boolean
  pickMode: boolean
  /** Patch della boundary condition sotto il mouse (evidenziata nel viewport). */
  hoveredPatch: string | null
  resetTick: number
  /** registrata dalla scena 3D: ritorna un PNG data URL del frame corrente */
  capture: (() => string | null) | null
  geometryStats: GeometryStats | null
  geometryValidation: GeometryValidation | null
  /** Aumenta quando l'STL sul server viene riscritto (es. scala) per
   *  forzare il ricaricamento nel viewport nonostante lo stesso URL. */
  geometryRevision: number

  toggleWireframe: () => void
  toggleDomain: () => void
  togglePickMode: () => void
  setHoveredPatch: (patch: string | null) => void
  resetView: () => void
  setCapture: (fn: (() => string | null) | null) => void
  setGeometryInfo: (stats: GeometryStats | null, validation: GeometryValidation | null) => void
  bumpGeometryRevision: () => void
}

export const useViewportStore = create<ViewportState>((set) => ({
  selections: [],
  addSelection: (point, name) =>
    set((s) => ({
      selections: [
        ...s.selections,
        {
          id: `sel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: name ?? `selection_${s.selections.length + 1}`,
          point,
          createdAt: Date.now(),
        },
      ],
    })),
  renameSelection: (id, name) =>
    set((s) => ({
      selections: s.selections.map((sel) => (sel.id === id ? { ...sel, name } : sel)),
    })),
  removeSelection: (id) =>
    set((s) => ({ selections: s.selections.filter((sel) => sel.id !== id) })),
  clearSelections: () => set({ selections: [] }),

  wireframe: false,
  showDomain: true,
  pickMode: false,
  hoveredPatch: null,
  resetTick: 0,
  capture: null,
  geometryStats: null,
  geometryValidation: null,
  geometryRevision: 0,

  toggleWireframe: () => set((s) => ({ wireframe: !s.wireframe })),
  toggleDomain: () => set((s) => ({ showDomain: !s.showDomain })),
  togglePickMode: () => set((s) => ({ pickMode: !s.pickMode })),
  setHoveredPatch: (hoveredPatch) => set({ hoveredPatch }),
  resetView: () => set((s) => ({ resetTick: s.resetTick + 1 })),
  setCapture: (fn) => set({ capture: fn }),
  setGeometryInfo: (geometryStats, geometryValidation) => set({ geometryStats, geometryValidation }),
  bumpGeometryRevision: () => set((s) => ({ geometryRevision: s.geometryRevision + 1 })),
}))
