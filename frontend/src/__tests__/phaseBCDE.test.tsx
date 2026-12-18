// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const get = vi.fn()
const put = vi.fn()
vi.mock('@/api/client', async (orig) => {
  const actual = await orig<typeof import('@/api/client')>()
  return {
    ...actual,
    apiClient: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a) },
  }
})

import { formatApiError, ApiError } from '@/api/client'
import { useProjectPersistence } from '@/hooks/useProjectPersistence'
import { useWizardStore, migratePersistedState } from '@/stores/wizardStore'
import { useUIStore } from '@/stores/uiStore'
import { CommandPalette } from '@/components/layout/CommandPalette'
import { SOLVERS } from '@/lib/solvers'

describe('B3 — migrazione ui_state.json', () => {
  it('stato v0 senza version -> v1 senza perdere i campi', () => {
    const migrated = migratePersistedState({ geometryFileName: 'a.stl', runSettings: { velocity: 3 } })
    expect(migrated).toMatchObject({ version: 1, geometryFileName: 'a.stl' })
    expect(migrated?.runSettings).toEqual({ velocity: 3 })
  })

  it('versione ignota o valore non oggetto -> null (default sicuri)', () => {
    expect(migratePersistedState({ version: 99, geometryFileName: 'x.stl' })).toBeNull()
    expect(migratePersistedState('rotto')).toBeNull()
    expect(migratePersistedState([])).toBeNull()
  })

  it('hydrate accetta v0 e mantiene i campi', () => {
    useWizardStore.getState().reset()
    useWizardStore.getState().hydrate({ geometryFileName: 'ala.stl', meshSettings: { meshType: 'cfMesh' } } as never)
    const s = useWizardStore.getState()
    expect(s.hydrated).toBe(true)
    expect(s.geometryFileName).toBe('ala.stl')
    expect(s.meshSettings.meshType).toBe('cfMesh')
    expect(s.loadStatus).toBe('ready')
  })
})

describe('B1/B2 — useProjectPersistence', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWizardStore.getState().reset()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })
  const err500 = Object.assign(new Error('500'), { status: 500 })
  const err404 = Object.assign(new Error('404'), { status: 404 })

  it('errore 500 -> loadStatus error e ui_state.json non sovrascritto', async () => {
    get.mockRejectedValue(err500)
    const { unmount } = renderHook(() => useProjectPersistence('c1'))
    await waitFor(() => expect(useWizardStore.getState().loadStatus).toBe('error'))
    expect(useWizardStore.getState().hydrated).toBe(false)
    act(() => { useWizardStore.getState().setRunSettings({ velocity: 20 }) })
    expect(put).not.toHaveBeenCalled()
    unmount()
  })

  it('404 -> default del progetto nuovo', async () => {
    get.mockImplementation((url: string) => {
      if (url.includes('/text/ui_state.json')) return Promise.reject(err404)
      return Promise.resolve({ data: { files: [] } })
    })
    renderHook(() => useProjectPersistence('c2'))
    await waitFor(() => expect(useWizardStore.getState().loadStatus).toBe('ready'))
    expect(useWizardStore.getState().hydrated).toBe(true)
  })

  it('errore poi Riprova -> salvato', async () => {
    get.mockImplementation((url: string) => {
      if (url.includes('/text/ui_state.json')) return Promise.resolve({ data: { content: JSON.stringify({ version: 1 }) } })
      return Promise.resolve({ data: { files: [] } })
    })
    put.mockRejectedValueOnce(new Error('rete')).mockResolvedValue({ data: { status: 'saved' } })
    const { result, unmount } = renderHook(() => useProjectPersistence('c3'))
    await waitFor(() => expect(useWizardStore.getState().hydrated).toBe(true))

    act(() => { useWizardStore.getState().setRunSettings({ velocity: 15 }) })
    act(() => { useWizardStore.getState().retrySave() })
    await waitFor(() => expect(result.current).toBe('error'))

    act(() => { useWizardStore.getState().retrySave() })
    await waitFor(() => expect(result.current).toBe('saved'))
    expect(put).toHaveBeenCalledTimes(2)
    unmount()
  })
})

describe('B6 — command palette Nuovo Progetto', () => {
  afterEach(cleanup)

  it('apre il modale tramite lo store condiviso', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    Element.prototype.scrollIntoView = vi.fn()
    useUIStore.setState({ commandPaletteOpen: true, createProjectOpen: false })
    render(
      <MemoryRouter initialEntries={['/']}>
        <CommandPalette />
      </MemoryRouter>,
    )
    const item = screen.getByText('Nuovo Progetto').closest('[cmdk-item]') as HTMLElement
    fireEvent.click(item)
    expect(useUIStore.getState().createProjectOpen).toBe(true)
    expect(useUIStore.getState().commandPaletteOpen).toBe(false)
  })
})

describe('D2 — errori strutturati tradotti', () => {
  it('stesso codice in IT e EN', () => {
    const apiErr = new ApiError('x', 401, 'x', 'auth.required')
    localStorage.setItem('openfoam-lang', 'it')
    expect(formatApiError(apiErr)).toBe('Autenticazione richiesta')
    localStorage.setItem('openfoam-lang', 'en')
    expect(formatApiError(apiErr)).toBe('Authentication required')
    localStorage.removeItem('openfoam-lang')
  })

  it('un codice sconosciuto ricade sul detail del server', () => {
    const err = { response: { data: { code: 'sconosciuto', detail: 'Dettaglio' } } }
    expect(formatApiError(err)).toBe('Dettaglio')
  })
})

describe('E1 — solver unici', () => {
  it('9 solver, interFoam incluso', () => {
    expect(SOLVERS).toHaveLength(9)
    expect(SOLVERS).toContain('interFoam')
  })
})
