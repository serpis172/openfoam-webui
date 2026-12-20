// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// Le pagine sono lazy: i mock valgono anche per `import()` dinamico.
vi.mock('@/features/projects/Dashboard', () => ({ Dashboard: () => <div>pagina dashboard</div> }))
// Il layout vero monta le rotte figlie con <Outlet />: il finto fa lo stesso.
vi.mock('@/components/layout/ProjectLayout', async () => {
  const { Outlet } = await import('react-router-dom')
  return { ProjectLayout: () => <div>pagina progetto<Outlet /></div> }
})
vi.mock('@/features/geometry/GeometryPage', () => ({ GeometryPage: () => <div>pagina geometria</div> }))
vi.mock('@/features/mesh/MeshPage', () => ({ MeshPage: () => <div>pagina mesh</div> }))
vi.mock('@/features/physics/PhysicsPage', () => ({ PhysicsPage: () => <div>pagina fisica</div> }))
vi.mock('@/features/boundaryConditions/BoundaryConditionsPage', () => ({
  BoundaryConditionsPage: () => <div>pagina boundary</div>,
}))
vi.mock('@/features/simulation/RunsPage', () => ({ RunsPage: () => <div>pagina simulazione</div> }))
vi.mock('@/features/files/FilesPage', () => ({ FilesPage: () => <div>pagina file</div> }))
vi.mock('@/features/results/ResultsPage', () => ({ ResultsPage: () => <div>pagina risultati</div> }))
vi.mock('@/features/settings/SettingsPage', () => ({ SettingsPage: () => <div>pagina impostazioni</div> }))
vi.mock('@/components/layout/AppShell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('@/features/auth/AuthGate', () => ({
  AuthGate: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

import App from '@/App'

function Probe() {
  return <div data-testid="loc">{useLocation().pathname}</div>
}

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('App', () => {
  afterEach(cleanup)

  it('mostra il caricamento finché la pagina lazy non è pronta', () => {
    renderAt('/')
    expect(screen.getByText('Caricamento…')).toBeTruthy()
  })

  it('serve la dashboard su / e /projects', async () => {
    renderAt('/')
    expect(await screen.findByText('pagina dashboard')).toBeTruthy()

    cleanup()
    renderAt('/projects')
    expect(await screen.findByText('pagina dashboard')).toBeTruthy()
  })

  it('serve le impostazioni', async () => {
    renderAt('/settings')
    expect(await screen.findByText('pagina impostazioni')).toBeTruthy()
  })

  it('porta /projects/:id alla geometria', async () => {
    renderAt('/projects/c1')
    expect(await screen.findByText('pagina geometria')).toBeTruthy()
    expect(screen.getByTestId('loc').textContent).toBe('/projects/c1/geometry')
    expect(screen.getByText('pagina progetto')).toBeTruthy()
  })

  it('instrada i passi del progetto', async () => {
    const steps: [string, string][] = [
      ['mesh', 'pagina mesh'],
      ['physics', 'pagina fisica'],
      ['boundary-conditions', 'pagina boundary'],
      ['runs', 'pagina simulazione'],
      ['results', 'pagina risultati'],
      ['files', 'pagina file'],
    ]

    for (const [path, text] of steps) {
      cleanup()
      renderAt(`/projects/c1/${path}`)
      expect(await screen.findByText(text)).toBeTruthy()
    }
  })

  it('riporta alla dashboard una rotta sconosciuta', async () => {
    renderAt('/non-esiste')
    expect(await screen.findByText('pagina dashboard')).toBeTruthy()
    expect(screen.getByTestId('loc').textContent).toBe('/')
  })
})
