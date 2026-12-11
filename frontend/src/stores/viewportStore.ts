import { create } from 'zustand'
import type { GeometryStats, GeometryValidation } from '@/types/geometry'

/** Stato condiviso fra il viewport centrale e i pannelli laterali. */
interface ViewportState {
  wireframe: boolean
  showDomain: boolean
  pickMode: boolean
  resetTick: number
  /** registrata dalla scena 3D: ritorna un PNG data URL del frame corrente */
  capture: (() => string | null) | null
  geometryStats: GeometryStats | null
  geometryValidation: GeometryValidation | null

  toggleWireframe: () => void
  toggleDomain: () => void
  togglePickMode: () => void
  resetView: () => void
  setCapture: (fn: (() => string | null) | null) => void
  setGeometryInfo: (stats: GeometryStats | null, validation: GeometryValidation | null) => void
}

export const useViewportStore = create<ViewportState>((set) => ({
  wireframe: false,
  showDomain: true,
  pickMode: false,
  resetTick: 0,
  capture: null,
  geometryStats: null,
  geometryValidation: null,

  toggleWireframe: () => set((s) => ({ wireframe: !s.wireframe })),
  toggleDomain: () => set((s) => ({ showDomain: !s.showDomain })),
  togglePickMode: () => set((s) => ({ pickMode: !s.pickMode })),
  resetView: () => set((s) => ({ resetTick: s.resetTick + 1 })),
  setCapture: (fn) => set({ capture: fn }),
  setGeometryInfo: (geometryStats, geometryValidation) => set({ geometryStats, geometryValidation }),
}))
