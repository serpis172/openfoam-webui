// @vitest-environment jsdom
import React from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const auth = {
  status: 'anonymous' as string,
  username: null as string | null,
  logout: vi.fn(),
  required: true,
  check: vi.fn(),
  login: vi.fn(),
  busy: false,
  error: null as string | null,
  sessionStore: null as string | null,
}
vi.mock('@/stores/authStore', () => ({ useAuthStore: () => auth }))

vi.mock('cmdk', () => {
  const Command = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
  Command.Input = ({ value, onValueChange, placeholder }: any) => (
    <input value={value} onChange={(e) => onValueChange(e.target.value)} placeholder={placeholder} />
  )
  Command.List = ({ children }: any) => <div>{children}</div>
  Command.Empty = ({ children }: any) => <div>{children}</div>
  Command.Group = ({ children }: any) => <div>{children}</div>
  Command.Item = ({ children, onSelect }: any) => <button onClick={onSelect}>{children}</button>
  return { Command }
})

vi.mock('echarts-for-react/lib/core', () => ({ default: () => <div data-testid="chart" /> }))
vi.mock('echarts/core', () => ({ use: vi.fn() }))
vi.mock('echarts/charts', () => ({ LineChart: {} }))
vi.mock('echarts/components', () => ({ GridComponent: {}, LegendComponent: {}, TooltipComponent: {} }))
vi.mock('echarts/renderers', () => ({ CanvasRenderer: {} }))

vi.mock('@/api/projects', () => ({ projectsApi: { get: vi.fn(), update: vi.fn() } }))
vi.mock('@/api/mesh', () => ({ meshApi: { report: vi.fn() } }))
vi.mock('@/api/runs', () => ({ runsApi: { list: vi.fn() } }))
vi.mock('@/hooks/useProjectPersistence', () => ({ useProjectPersistence: () => 'saved' }))
const viewportMock = vi.hoisted(() => ({ boom: false }))
vi.mock('@/components/viewport/ProjectViewport', () => ({
  ProjectViewport: () => {
    if (viewportMock.boom) throw new Error('viewport esploso')
    return <div>viewport 3d</div>
  },
}))

import { projectsApi } from '@/api/projects'
import { meshApi } from '@/api/mesh'
import { runsApi } from '@/api/runs'
import { AppShell } from '@/components/layout/AppShell'
import { Sidebar } from '@/components/layout/Sidebar'
import { Topbar } from '@/components/layout/Topbar'
import { CommandPalette } from '@/components/layout/CommandPalette'
import { ProjectLayout } from '@/components/layout/ProjectLayout'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { ToastProvider } from '@/hooks/useToast'
import { ResidualsChart } from '@/components/charts/ResidualsChart'
import { useUIStore } from '@/stores/uiStore'
import { useProjectStore } from '@/stores/projectStore'
import { useWizardStore } from '@/stores/wizardStore'

const getProject = vi.mocked(projectsApi.get)
const updateProject = vi.mocked(projectsApi.update)
const meshReport = vi.mocked(meshApi.report)
const listRuns = vi.mocked(runsApi.list)

const project = {
  id: 'c1',
  name: 'Caso uno',
  description: '',
  solver: 'simpleFoam',
  status: 'draft' as const,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  tags: [],
}

function Probe() {
  const location = useLocation()
  return <div data-testid="loc">{location.pathname}</div>
}

function renderAt(path: string, ui: React.ReactElement) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      {ui}
      <Probe />
    </MemoryRouter>,
  )
}

describe('Sidebar', () => {
  beforeEach(() => useUIStore.setState({ sidebarCollapsed: false }))
  afterEach(cleanup)

  it('mostra le voci, la voce attiva e la versione', () => {
    const { container } = renderAt('/projects', <Sidebar collapsed={false} />)

    expect(screen.getByText('Dashboard')).toBeTruthy()
    expect(screen.getByText('Progetti')).toBeTruthy()
    expect(container.textContent).toContain('Versione')

    const active = screen.getByText('Progetti').closest('a')!
    expect(active.className).toContain('bg-primary/10')
  })

  it('si comprime e nasconde le etichette', () => {
    const { container } = renderAt('/', <Sidebar collapsed={false} />)

    fireEvent.click(container.querySelector('nav')!.parentElement!.querySelector('button')!)

    expect(useUIStore.getState().sidebarCollapsed).toBe(true)

    cleanup()
    renderAt('/', <Sidebar collapsed />)
    expect(screen.queryByText('Dashboard')).toBeNull()
    expect(screen.queryByText('Versione')).toBeNull()
  })
})

describe('Topbar', () => {
  beforeEach(() => {
    useUIStore.setState({ theme: 'dark', commandPaletteOpen: false })
    useProjectStore.setState({ currentProject: null })
    auth.status = 'anonymous'
    auth.username = null
    auth.logout.mockReset()
  })
  afterEach(cleanup)

  it('mostra il progetto corrente e apre il command palette', () => {
    useProjectStore.setState({ currentProject: project })
    renderAt('/', <Topbar />)

    expect(screen.getByText('Caso uno')).toBeTruthy()
    fireEvent.click(screen.getByText('Cerca...'))
    expect(useUIStore.getState().commandPaletteOpen).toBe(true)
  })

  it('cambia tema', () => {
    renderAt('/', <Topbar />)

    fireEvent.click(screen.getByTitle('Passa al tema chiaro'))
    expect(useUIStore.getState().theme).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('fa il logout solo con una sessione attiva', () => {
    const { rerender } = renderAt('/', <Topbar />)
    expect(screen.queryByTitle(/Esci/)).toBeNull()

    auth.status = 'authenticated'
    auth.username = 'admin'
    rerender(
      <MemoryRouter initialEntries={['/']}>
        <Topbar />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByTitle('Esci (admin)'))
    expect(auth.logout).toHaveBeenCalled()
  })
})

describe('AppShell', () => {
  beforeEach(() => useUIStore.setState({ sidebarCollapsed: false }))
  afterEach(cleanup)

  it('mostra la sidebar fuori da un progetto', () => {
    const { container } = renderAt('/', <AppShell><p>contenuto</p></AppShell>)

    expect(screen.getByText('contenuto')).toBeTruthy()
    expect(screen.getByText('Dashboard')).toBeTruthy()
    expect(container.querySelector('main')!.className).toContain('overflow-auto')
  })

  it('la nasconde dentro un progetto', () => {
    const { container } = renderAt('/projects/c1/geometry', <AppShell><p>contenuto</p></AppShell>)

    expect(screen.queryByText('Dashboard')).toBeNull()
    expect(container.querySelector('main')!.className).toContain('overflow-hidden')
  })
})

describe('CommandPalette', () => {
  beforeEach(() => {
    useUIStore.setState({ commandPaletteOpen: false })
    useProjectStore.setState({ currentProject: null })
  })
  afterEach(cleanup)

  it('apre e chiude con Ctrl+K', () => {
    renderAt('/', <CommandPalette />)

    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    expect(useUIStore.getState().commandPaletteOpen).toBe(true)

    fireEvent.keyDown(document, { key: 'k', metaKey: true })
    expect(useUIStore.getState().commandPaletteOpen).toBe(false)
  })

  it('naviga da una voce e chiude il palette', () => {
    useUIStore.setState({ commandPaletteOpen: true })
    renderAt('/', <CommandPalette />)

    fireEvent.click(screen.getByText('Progetti'))
    expect(screen.getByTestId('loc').textContent).toBe('/projects')
    expect(useUIStore.getState().commandPaletteOpen).toBe(false)
  })

  it('propone la simulazione del progetto aperto', () => {
    useProjectStore.setState({ currentProject: project })
    useUIStore.setState({ commandPaletteOpen: true })
    renderAt('/', <CommandPalette />)

    fireEvent.click(screen.getByText('Avvia Simulazione (Caso uno)'))
    expect(screen.getByTestId('loc').textContent).toBe('/projects/c1/runs')
  })

  it('filtra i comandi dal campo di ricerca', () => {
    useUIStore.setState({ commandPaletteOpen: true })
    renderAt('/', <CommandPalette />)

    fireEvent.change(screen.getByPlaceholderText('Cerca comandi...'), { target: { value: 'progetti' } })
    expect((screen.getByPlaceholderText('Cerca comandi...') as HTMLInputElement).value).toBe('progetti')
  })
})

describe('ErrorBoundary', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('mostra l\'errore al posto del contenuto', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function Boom(): React.ReactElement {
      throw new Error('esploso')
    }

    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    )

    expect(screen.getByText('Si è verificato un errore')).toBeTruthy()
    expect(screen.getByText('esploso')).toBeTruthy()
    expect(screen.getByText('Ricarica')).toBeTruthy()
    expect(consoleSpy).toHaveBeenCalled()
  })

  it('lascia passare i figli quando non ci sono errori', () => {
    render(
      <ErrorBoundary>
        <p>tutto ok</p>
      </ErrorBoundary>,
    )
    expect(screen.getByText('tutto ok')).toBeTruthy()
  })

  it('ricarica la pagina dal pulsante Ricarica', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reload = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } })
    function Boom(): React.ReactElement {
      throw new Error('esploso')
    }

    try {
      render(
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>,
      )
      fireEvent.click(screen.getByText('Ricarica'))
      expect(reload).toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
      consoleSpy.mockRestore()
    }
  })
})

describe('ResidualsChart', () => {
  afterEach(cleanup)

  it('spiega quando non ci sono residui', () => {
    render(<ResidualsChart residuals={{}} />)
    expect(screen.getByText('Nessun dato residui disponibile')).toBeTruthy()
  })

  it('disegna un grafico quando ci sono residui', () => {
    const { container } = render(<ResidualsChart residuals={{ Ux: [1, 0.5], p: [2, 1] }} />)

    expect(screen.getByTestId('chart')).toBeTruthy()
    expect(container.textContent).not.toContain('Nessun dato residui disponibile')
  })
})

describe('ProjectLayout', () => {
  function renderLayout() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/projects/c1/geometry']}>
            <Routes>
              <Route path="/projects" element={<div>lista progetti</div>} />
              <Route path="/projects/:projectId" element={<ProjectLayout />}>
                <Route path="geometry" element={<div>pannello geometria</div>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    viewportMock.boom = false
    localStorage.clear()
    useWizardStore.getState().reset()
    useWizardStore.getState().hydrate({})
    getProject.mockResolvedValue({ meta: project, config: {} })
    meshReport.mockResolvedValue({ status: 'not_generated', hasPreview: false, issues: [] })
    listRuns.mockResolvedValue([])
    updateProject.mockResolvedValue(project)
  })

  afterEach(cleanup)

  it('mostra l\'attesa finché lo stato non è caricato', () => {
    useWizardStore.getState().reset()
    renderLayout()

    expect(screen.getByText(/Caricamento progetto/)).toBeTruthy()
  })

  it('mostra un errore con Riprova e il link alla lista se il progetto non arriva', async () => {
    getProject.mockRejectedValue(new Error('404'))
    renderLayout()

    expect(await screen.findByText('Impossibile aprire il progetto')).toBeTruthy()
    expect(screen.getByText('Riprova')).toBeTruthy()
    const back = screen.getByText('Torna ai progetti').closest('a') as HTMLAnchorElement
    expect(back.getAttribute('href')).toBe('/projects')
  })

  it('mostra i passi con il loro stato e il pannello corrente', async () => {
    listRuns.mockResolvedValue([
      { id: 'r1', projectId: 'c1', status: 'completed', progress: 0, currentStep: 'simpleFoam', cores: 4 },
    ])
    const { container } = renderLayout()

    expect(await screen.findByText('Caso uno')).toBeTruthy()
    expect(screen.getByText('simpleFoam')).toBeTruthy()
    expect(screen.getByText('pannello geometria')).toBeTruthy()
    expect(screen.getByText('viewport 3d')).toBeTruthy()
    expect(screen.getByText('Salvato')).toBeTruthy()
    expect(screen.getByLabelText('Passi del progetto')).toBeTruthy()
    expect(screen.getAllByLabelText('completato').length).toBeGreaterThanOrEqual(2)
    expect(container.textContent).toContain('Condizioni al contorno')
  })

  it('un errore del viewport non spegne il resto della pagina', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    viewportMock.boom = true
    renderLayout()

    expect(await screen.findByText('Si è verificato un errore')).toBeTruthy()
    expect(screen.getByText('viewport esploso')).toBeTruthy()
    expect(screen.getByText('pannello geometria')).toBeTruthy()
    expect(screen.getByLabelText('Passi del progetto')).toBeTruthy()
    consoleSpy.mockRestore()
  })

  it('rinomina il progetto dal titolo', async () => {
    renderLayout()

    fireEvent.click(await screen.findByTitle('Rinomina'))
    const input = screen.getByDisplayValue('Caso uno') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Nuovo nome' } })
    fireEvent.blur(input)

    await waitFor(() => expect(updateProject).toHaveBeenCalledWith('c1', { name: 'Nuovo nome' }))
  })

  it('ridimensiona il pannello delle proprietà', async () => {
    renderLayout()
    await screen.findByText('Caso uno')

    const separator = screen.getByRole('separator')
    fireEvent.mouseDown(separator)
    fireEvent.mouseMove(window, { clientX: 300 })
    fireEvent.mouseUp(window)

    expect(localStorage.getItem('ofw.propsWidth')).toBeTruthy()
  })

  it('segnala la rinomina non riuscita', async () => {
    updateProject.mockRejectedValue(new Error('caso bloccato da un job'))
    renderLayout()

    fireEvent.click(await screen.findByTitle('Rinomina'))
    const input = screen.getByDisplayValue('Caso uno') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Nuovo nome' } })
    fireEvent.blur(input)

    expect(await screen.findByText('Rinomina non riuscita')).toBeTruthy()
    expect(screen.getByText('caso bloccato da un job')).toBeTruthy()
  })

  it('aggiorna la larghezza del pannello quando la finestra cambia', async () => {
    const { container } = renderLayout()
    await screen.findByText('Caso uno')

    const aside = container.querySelector('aside') as HTMLElement
    expect(aside.style.width).toBe('460px')

    window.innerWidth = 800
    fireEvent(window, new Event('resize'))
    expect(aside.style.width).toBe('')

    window.innerWidth = 1024
  })
})
