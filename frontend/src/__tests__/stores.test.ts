// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { useProjectStore } from '@/stores/projectStore'
import { useResultsStore } from '@/stores/resultsStore'
import { useViewportStore } from '@/stores/viewportStore'
import type { Project } from '@/types/project'

const project: Project = {
  id: 'p1',
  name: 'Caso uno',
  solver: 'simpleFoam',
  status: 'draft',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  tags: [],
}

describe('projectStore', () => {
  beforeEach(() => {
    useProjectStore.setState({ currentProject: null, projects: [], isLoading: false, error: null })
  })

  it('salva il progetto corrente e la lista', () => {
    useProjectStore.getState().setCurrentProject(project)
    useProjectStore.getState().setProjects([project])

    expect(useProjectStore.getState().currentProject?.id).toBe('p1')
    expect(useProjectStore.getState().projects).toHaveLength(1)
  })

  it('registra caricamento ed errore', () => {
    useProjectStore.getState().setLoading(true)
    expect(useProjectStore.getState().isLoading).toBe(true)

    useProjectStore.getState().setError('rete assente')
    expect(useProjectStore.getState().error).toBe('rete assente')

    useProjectStore.getState().setCurrentProject(null)
    expect(useProjectStore.getState().currentProject).toBeNull()
  })
})

describe('resultsStore', () => {
  it('aggiorna i parametri della vista', () => {
    useResultsStore.getState().set({ field: 'U', slice: { enabled: false, normal: 'z', position: 0.2 } })

    expect(useResultsStore.getState().field).toBe('U')
    expect(useResultsStore.getState().slice.normal).toBe('z')
  })

  it('reset riporta ai valori iniziali', () => {
    useResultsStore.getState().set({ field: 'k', rangeMode: 'manual', min: 5, max: 9 })
    useResultsStore.getState().reset()

    expect(useResultsStore.getState().field).toBe('p')
    expect(useResultsStore.getState().rangeMode).toBe('auto')
    expect(useResultsStore.getState().min).toBe(0)
  })
})

describe('viewportStore', () => {
  it('alterna wireframe, dominio e vista', () => {
    const start = useViewportStore.getState()

    start.toggleWireframe()
    expect(useViewportStore.getState().wireframe).toBe(true)

    start.toggleDomain()
    expect(useViewportStore.getState().showDomain).toBe(false)

    const tick = useViewportStore.getState().resetTick
    useViewportStore.getState().resetView()
    expect(useViewportStore.getState().resetTick).toBe(tick + 1)
  })

  it('registra la funzione di cattura e le statistiche', () => {
    const capture = () => 'data:image/png;base64,xx'
    useViewportStore.getState().setCapture(capture)
    expect(useViewportStore.getState().capture?.()).toBe('data:image/png;base64,xx')

    useViewportStore.getState().setGeometryInfo(
      { triangles: 10 } as never,
      { watertight: true } as never,
    )
    expect(useViewportStore.getState().geometryStats).toEqual({ triangles: 10 })
    expect(useViewportStore.getState().geometryValidation).toEqual({ watertight: true })
  })
})
