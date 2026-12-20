import { create } from 'zustand'
import type { ColormapName } from '@/lib/colormaps'

type Axis = 'x' | 'y' | 'z'

interface ResultsViewState {
  timeIndex: number | null // null = ultimo
  field: string
  colormap: ColormapName
  rangeMode: 'auto' | 'manual'
  min: number
  max: number
  surface: { enabled: boolean; opacity: number }
  slice: { enabled: boolean; normal: Axis; position: number }
  clip: { enabled: boolean; normal: Axis; position: number; invert: boolean }
  streamlines: { enabled: boolean; seeds: number }
  iso: { enabled: boolean; field: string; value: number | null }

  set: (patch: Partial<Omit<ResultsViewState, 'set' | 'reset'>>) => void
  reset: () => void
}

const initial = {
  timeIndex: null as number | null,
  field: 'p',
  colormap: 'turbo' as ColormapName,
  rangeMode: 'auto' as const,
  min: 0,
  max: 1,
  // semitrasparente ma leggibile: i contorni sulla superficie si vedono,
  // e con le linee di flusso attive si intravede anche l'interno.
  surface: { enabled: true, opacity: 0.7 },
  slice: { enabled: true, normal: 'y' as Axis, position: 0.5 },
  clip: { enabled: false, normal: 'y' as Axis, position: 0.5, invert: false },
  streamlines: { enabled: true, seeds: 10 },
  iso: { enabled: false, field: 'p', value: null as number | null },
}

export const useResultsStore = create<ResultsViewState>((set) => ({
  ...initial,
  set: (patch) => set(patch),
  reset: () => set(initial),
}))
