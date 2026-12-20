// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }))

vi.mock('@/api/client', () => ({
  apiClient: { get: mocks.get, put: mocks.put },
  get: async (url: string, params?: Record<string, unknown>) => (await mocks.get(url, { params })).data,
}))

import { useProjectPersistence } from '@/hooks/useProjectPersistence'
import { useWizardStore } from '@/stores/wizardStore'

const get = mocks.get
const put = mocks.put

const SAVED = { version: 1, geometryFileName: 'wing.stl' }
const DEBOUNCE_WAIT = { timeout: 4000 }

const savedPayload = (i = 0) =>
  JSON.parse((put.mock.calls[i][1] as unknown as { content: string }).content)

/** attende che lo stato del progetto salvato sia stato caricato */
async function hydrated() {
  await waitFor(() => expect(useWizardStore.getState().hydrated).toBe(true))
}

describe('useProjectPersistence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWizardStore.getState().reset()
    useWizardStore.setState({ revision: 0, hydrated: false })

    get.mockImplementation((async (url: string) => {
      if (url.endsWith('/list')) return { data: { files: [{ path: 'constant/triSurface/wing.stl' }] } }
      return { data: { content: JSON.stringify(SAVED) } }
    }) as never)
    put.mockResolvedValue({ data: {} } as never)
  })

  afterEach(() => {
    cleanup()
  })

  it('carica lo stato del progetto senza innescare un salvataggio', async () => {
    const { result } = renderHook(() => useProjectPersistence('p1'))

    await hydrated()
    await waitFor(() => expect(useWizardStore.getState().geometryFileName).toBe('wing.stl'))
    expect(get).toHaveBeenCalledWith('/files/p1/text/ui_state.json')
    expect(result.current).toBe('idle')

    // oltre la finestra del debounce: nessun PUT, il caricamento non e' una modifica
    await new Promise((r) => setTimeout(r, 1400))
    expect(put).not.toHaveBeenCalled()
  })

  it('salva lo stato modificato dopo il debounce', async () => {
    const { result } = renderHook(() => useProjectPersistence('p1'))
    await hydrated()
    put.mockClear()

    act(() => useWizardStore.getState().setMeshSettings({ globalSize: 0.25 }))
    expect(put).not.toHaveBeenCalled()

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1), DEBOUNCE_WAIT)
    expect(put.mock.calls[0][0]).toBe('/files/p1/text/ui_state.json')
    expect(savedPayload().meshSettings.globalSize).toBe(0.25)
    await waitFor(() => expect(result.current).toBe('saved'))
  })

  it('scrive il salvataggio pendente allo smontaggio, prima del debounce', async () => {
    const { unmount } = renderHook(() => useProjectPersistence('p1'))
    await hydrated()
    put.mockClear()

    act(() => useWizardStore.getState().setPhysicsConfig({ solver: 'pisoFoam' }))
    unmount() // il timer del debounce viene solo cancellato

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(put.mock.calls[0][0]).toBe('/files/p1/text/ui_state.json')
    expect(savedPayload().physicsConfig.solver).toBe('pisoFoam')
  })

  it('scrive il progetto precedente quando si cambia progetto', async () => {
    const { rerender } = renderHook(({ id }: { id: string }) => useProjectPersistence(id), {
      initialProps: { id: 'p1' },
    })
    await hydrated()
    put.mockClear()

    act(() => useWizardStore.getState().setRunSettings({ velocity: 42 }))
    rerender({ id: 'p2' })

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(put.mock.calls[0][0]).toBe('/files/p1/text/ui_state.json')
    expect(savedPayload().runSettings.velocity).toBe(42)

    // e il nuovo progetto viene caricato da zero
    await waitFor(() => expect(get).toHaveBeenCalledWith('/files/p2/text/ui_state.json'))
    await hydrated()
  })

  it('tiene le modifiche da risalvare dopo un errore', async () => {
    const { result } = renderHook(() => useProjectPersistence('p1'))
    await hydrated()
    put.mockClear()

    put.mockRejectedValueOnce(new Error('caso bloccato da un job in corso'))
    act(() => useWizardStore.getState().setBoundaryConditions([]))
    act(() => useWizardStore.getState().setRunSettings({ endTime: 500 }))

    await waitFor(() => expect(result.current).toBe('error'), DEBOUNCE_WAIT)

    // una nuova modifica programma un altro salvataggio, che ora riesce
    act(() => useWizardStore.getState().setRunSettings({ writeInterval: 50 }))
    await waitFor(() => expect(result.current).toBe('saved'), DEBOUNCE_WAIT)
    expect(savedPayload(put.mock.calls.length - 1).runSettings.writeInterval).toBe(50)
  })

  it('riconosce un STL già caricato e applica le BC predefinite', async () => {
    get.mockImplementation((async (url: string) => {
      if (url.endsWith('/text/ui_state.json')) {
        return { data: { content: JSON.stringify({ version: 1, geometryFileName: null, meshSettings: { meshType: 'snappyHexMesh' }, boundaryConditions: [] }) } }
      }
      if (url.endsWith('/list')) {
        return { data: { files: [{ path: 'constant/triSurface/car.stl' }] } }
      }
      return { data: { files: [] } }
    }) as never)

    renderHook(() => useProjectPersistence('p1'))
    await hydrated()

    await waitFor(() => expect(useWizardStore.getState().geometryFileName).toBe('car.stl'))
    expect(useWizardStore.getState().boundaryConditions.map((b) => b.patchName)).toContain('car')
  })

  it('scarta un nome geometria salvato se il file non esiste nel caso', async () => {
    get.mockImplementation((async (url: string) => {
      if (url.endsWith('/text/ui_state.json')) {
        return { data: { content: JSON.stringify({ version: 1, geometryFileName: 'caca.STL' }) } }
      }
      return { data: { files: [] } }
    }) as never)

    renderHook(() => useProjectPersistence('p1'))
    await hydrated()

    expect(useWizardStore.getState().geometryFileName).toBeNull()
  })
})
