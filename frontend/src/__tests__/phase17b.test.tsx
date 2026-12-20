// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

const client = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  upload: vi.fn(),
  downloadBlob: vi.fn(),
  apiClient: { get: vi.fn() },
}))

vi.mock('@/api/client', () => client)

import { GeometryUpload } from '@/features/geometry/GeometryUpload'
import { MeshSettingsForm } from '@/features/mesh/MeshSettingsForm'
import { ToastProvider } from '@/hooks/useToast'
import { defaultMeshSettings } from '@/stores/wizardStore'
import { mapMeshSettings } from '@/lib/configMapping'
import type { MeshSettings } from '@/types/mesh'

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Fase B1 — GET /api/meta sorgente unica', () => {
  it('usa solver/estensioni da /api/meta e aggiorna accettati e testo', async () => {
    client.get.mockResolvedValue({
      solvers: ['simpleFoam'],
      terminal_commands: [],
      geometry_extensions: ['.obj', '.stl'],
    })

    const { container } = renderWithQuery(<GeometryUpload projectId="c1" />)

    await waitFor(() => {
      expect(container.textContent).toContain('Formati supportati: OBJ, STL')
    })
    expect(client.get).toHaveBeenCalledWith('/meta')
    const accept = container.querySelector('input[type="file"]')?.getAttribute('accept') ?? ''
    expect(accept).toContain('.obj')
    expect(accept).toContain('.stl')
    expect(accept).not.toContain('.vtk')
  })

  it('se /meta fallisce usa il fallback locale', async () => {
    client.get.mockRejectedValue(new Error('rete assente'))

    const { container } = renderWithQuery(<GeometryUpload projectId="c1" />)

    await waitFor(() => expect(client.get).toHaveBeenCalledWith('/meta'))
    expect(container.textContent).toContain('Formati supportati: STL, OBJ, VTK, VTP')
  })
})

describe('Fase B3 — form mesh per mesher attivo', () => {
  const base: MeshSettings = { ...defaultMeshSettings }
  const noop = () => {}

  it('blockMesh non mostra raffinamento né seed', () => {
    const { container } = render(
      <MeshSettingsForm settings={{ ...base, meshType: 'blockMesh' }} onChange={noop} />,
    )
    expect(container.textContent).not.toContain('Raffinamento Superficiale')
    expect(container.textContent).not.toContain('Raffinamento volume')
    expect(screen.queryByLabelText('Punto di seed nel fluido (location in mesh)')).toBeNull()
  })

  it('snappyHexMesh mostra seed, superficie e volume refinement', () => {
    const { container, rerender } = render(
      <MeshSettingsForm settings={{ ...base, meshType: 'snappyHexMesh' }} onChange={noop} />,
    )
    expect(screen.getByLabelText('Punto di seed nel fluido (location in mesh)')).toBeTruthy()
    expect(container.textContent).toContain('Raffinamento Superficiale')
    expect(container.textContent).toContain('Raffinamento volume: livello 2')
    const volume = screen.getByLabelText(/Raffinamento volume/) as HTMLInputElement
    expect(volume.value).toBe('2')

    rerender(<MeshSettingsForm settings={{ ...base, meshType: 'cfMesh' }} onChange={noop} />)
    expect(screen.queryByLabelText('Punto di seed nel fluido (location in mesh)')).toBeNull()
    expect(container.textContent).toContain('Raffinamento Superficiale')
    expect(container.textContent).not.toContain('Raffinamento volume')
  })

  it('mapMeshSettings invia refinement_levels da volumeRefinement', () => {
    const mapped = mapMeshSettings(
      { ...base, meshType: 'snappyHexMesh', volumeRefinement: 5 },
      'wing.stl',
    )
    expect(mapped.refinement_levels).toBe(5)
    expect(mapped.surface_refinement).toBe(base.surfaceRefinement)
  })
})
