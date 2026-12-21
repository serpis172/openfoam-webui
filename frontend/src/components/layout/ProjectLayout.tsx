import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowLeft, BarChart3, Box, CheckCircle2, ChevronLeft, ChevronRight, Circle, CloudOff, FolderOpen, Grid, Layers, Loader, Play, RefreshCw, Share2, Wind,
} from 'lucide-react'
import { projectsApi } from '@/api/projects'
import { meshApi } from '@/api/mesh'
import { runsApi } from '@/api/runs'
import { filesApi } from '@/api/files'
import { useProjectStore } from '@/stores/projectStore'
import { useWizardStore } from '@/stores/wizardStore'
import { useProjectPersistence } from '@/hooks/useProjectPersistence'
import { ProjectViewport } from '@/components/viewport/ProjectViewport'
import { formatApiError } from '@/api/client'
import { useToast } from '@/hooks/useToast'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Button } from '@/components/ui/Button'
import { pollWhileVisible } from '@/lib/polling'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { useAuthStore } from '@/stores/authStore'
import type { Run } from '@/types/run'
import { ShareDialog } from './ShareDialog'

type StepState = 'done' | 'warn' | 'todo' | 'busy'

const STEPS = [
  { path: 'geometry', label: 'Geometria', icon: Box },
  { path: 'mesh', label: 'Mesh', icon: Grid },
  { path: 'physics', label: 'Fisica', icon: Wind },
  { path: 'boundary-conditions', label: 'Condizioni al contorno', icon: Layers },
  { path: 'runs', label: 'Simulazione', icon: Play },
  { path: 'results', label: 'Risultati', icon: BarChart3 },
  { path: 'files', label: 'File', icon: FolderOpen },
] as const

const MIN_W = 380
const MAX_W = 760

/** Workspace a tre pannelli (ROADMAP 2.1): albero dei passi (sinistra),
 * viewport 3D persistente (centro), proprieta' del passo corrente (destra). */
export function ProjectLayout() {
  const { projectId } = useParams<{ projectId: string }>()
  const { pathname } = useLocation()
  const setCurrentProject = useProjectStore((s) => s.setCurrentProject)
  const { toast } = useToast()
  const { t } = useI18n()
  const { role, username } = useAuthStore()
  const [shareOpen, setShareOpen] = useState(false)
  const queryClient = useQueryClient()
  const saveStatus = useProjectPersistence(projectId)
  const hydrated = useWizardStore((s) => s.hydrated)
  const loadStatus = useWizardStore((s) => s.loadStatus)
  const loadError = useWizardStore((s) => s.loadError)
  const reload = useWizardStore((s) => s.reload)
  const retrySave = useWizardStore((s) => s.retrySave)
  const geometryFileName = useWizardStore((s) => s.geometryFileName)
  const bcCount = useWizardStore((s) => s.boundaryConditions.length)
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState('')

  const [width, setWidth] = useState(() => Number(localStorage.getItem('ofw.propsWidth')) || 460)
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  const dragging = useRef(false)

  const saveWidth = (value: number) => {
    const next = Math.min(MAX_W, Math.max(MIN_W, value))
    setWidth(next)
    localStorage.setItem('ofw.propsWidth', String(next))
  }

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => projectsApi.get(projectId!),
    enabled: !!projectId,
  })
  const meshQ = useQuery({ queryKey: ['meshReport', projectId], queryFn: () => meshApi.report(projectId!), enabled: !!projectId })
  const runsQ = useQuery({
    queryKey: ['runs', projectId], queryFn: () => runsApi.list(projectId!), enabled: !!projectId,
    refetchInterval: pollWhileVisible((q) => ((q.state.data as Run[] | undefined)?.some((r) => !['completed', 'failed', 'cancelled'].includes(r.status)) ? 3000 : 10000)),
  })
  const geometryFilesQ = useQuery({
    queryKey: ['geometryFiles', projectId],
    queryFn: () => filesApi.listFolder(projectId!, 'constant/triSurface'),
    enabled: !!projectId,
  })

  useEffect(() => {
    setCurrentProject(data?.meta ?? null)
    return () => setCurrentProject(null)
  }, [data, setCurrentProject])

  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (!dragging.current) return
      setWidth(Math.min(MAX_W, Math.max(MIN_W, window.innerWidth - e.clientX)))
    }
    const up = () => {
      if (dragging.current) localStorage.setItem('ofw.propsWidth', String(width))
      dragging.current = false
      document.body.style.cursor = ''
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
  }, [width])

  if (!projectId) return <Navigate to="/projects" replace />

  if (loadStatus === 'error') {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 p-8 text-center">
        <AlertTriangle className="w-8 h-8 text-bad-strong" />
        <h2 className="text-lg font-semibold">{t('Impossibile caricare lo stato del progetto')}</h2>
        <p className="text-sm text-muted-foreground max-w-md">{loadError}</p>
        <div className="flex gap-2">
          <Button onClick={reload} className="gap-2"><RefreshCw className="w-4 h-4" /> {t('Riprova')}</Button>
          <Link to="/projects" className="inline-flex items-center rounded-md border px-3 py-2 text-sm">{t('Torna ai progetti')}</Link>
        </div>
      </div>
    )
  }

  if (isLoading || !hydrated) {
    return <div className="flex items-center justify-center h-full gap-2 text-muted-foreground"><Loader className="w-5 h-5 animate-spin" /> {t('Caricamento progetto…')}</div>
  }

  if (isError || !data?.meta) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 p-8 text-center">
        <AlertTriangle className="w-8 h-8 text-bad-strong" />
        <h2 className="text-lg font-semibold">{t('Impossibile aprire il progetto')}</h2>
        <p className="text-sm text-muted-foreground max-w-md">{formatApiError(error)}</p>
        <div className="flex gap-2">
          <Button onClick={() => refetch()} className="gap-2"><RefreshCw className="w-4 h-4" /> {t('Riprova')}</Button>
          <Link to="/projects" className="inline-flex items-center rounded-md border px-3 py-2 text-sm">{t('Torna ai progetti')}</Link>
        </div>
      </div>
    )
  }

  const ACTIVE_STATUSES = ['queued', 'preparing', 'meshing', 'running', 'postprocessing']
  const allRuns = runsQ.data ?? []
  // I job "solo mesh" non devono accendere la rotellina su Simulazione:
  // lo stato del meshing vive sulla fase Mesh.
  const runJobs = allRuns.filter((r) => (r.kind ?? 'run') === 'run')
  const meshJobs = allRuns.filter((r) => r.kind === 'mesh')
  const activeMeshJob = meshJobs.some((r) => ACTIVE_STATUSES.includes(r.status))
  const lastRun = runJobs[0]
  const physicsConfigured = Boolean((data.config as { physics?: { solver?: string } } | undefined)?.physics?.solver)
  const geometryExists = geometryFileName
    ? (Array.isArray(geometryFilesQ.data) ? geometryFilesQ.data.some((f) => f.path.split('/').pop() === geometryFileName) : true)
    : false
  const state: Record<string, StepState | undefined> = {
    geometry: geometryExists ? 'done' : 'todo',
    mesh: activeMeshJob
      ? 'busy'
      : meshQ.data?.status === 'ready'
        ? (meshQ.data.valid === false ? 'warn' : 'done')
        : 'todo',
    physics: physicsConfigured ? 'done' : 'todo',
    'boundary-conditions': bcCount > 0 ? 'done' : 'todo',
    runs: !lastRun ? 'todo' : ACTIVE_STATUSES.includes(lastRun.status) ? 'busy' : lastRun.status === 'completed' ? 'done' : 'warn',
    results: lastRun?.status === 'completed' ? 'done' : 'todo',
    files: undefined, // passo informativo: nessun pallino di stato
  }
  const stepIndex = STEPS.findIndex((step) => pathname.endsWith(`/${step.path}`))
  const prevStep = stepIndex > 0 ? STEPS[stepIndex - 1] : null
  const nextStep = stepIndex >= 0 && stepIndex < STEPS.length - 1 ? STEPS[stepIndex + 1] : null

  return (
    <div className="h-full flex flex-col">
      <div className="h-10 shrink-0 border-b bg-panel text-slate-200 flex items-center gap-3 px-3 text-sm">
        <Link to="/projects" className="flex items-center gap-1 text-slate-300 hover:text-white"><ArrowLeft className="w-4 h-4" /> {t('Progetti')}</Link>
        <span className="text-slate-500">/</span>
        {editingName ? (
          <input
            autoFocus
            className="font-medium truncate bg-white/10 rounded px-1 text-white"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={async () => {
              setEditingName(false)
              if (nameDraft.trim() && nameDraft !== data.meta.name) {
                try {
                  await projectsApi.update(projectId!, { name: nameDraft.trim() })
                  await queryClient.invalidateQueries({ queryKey: ['project', projectId] })
                  await queryClient.invalidateQueries({ queryKey: ['projects'] })
                } catch (e) {
                  toast({
                    title: t('Rinomina non riuscita'),
                    description: formatApiError(e),
                    variant: 'destructive',
                  })
                }
              }
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
          />
        ) : (
          <button className="font-medium truncate hover:underline" onClick={() => { setNameDraft(data.meta.name); setEditingName(true) }} title={t('Rinomina')}>{data.meta.name}</button>
        )}
        {(role === 'admin' || (!!username && data.meta.owner === username)) && (
          <button
            className="p-1 rounded hover:bg-white/10 text-slate-300"
            onClick={() => setShareOpen(true)}
            title={t('Condividi progetto')}
            aria-label={t('Condividi progetto')}
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>
        )}
        <span className="text-xs text-slate-400">{data.meta.solver}</span>
        <div className="flex-1" />
        <span className={cn('flex items-center gap-1 text-xs', saveStatus === 'error' ? 'text-bad' : 'text-slate-400')}>
          {saveStatus === 'saving' && <><Loader className="w-3 h-3 animate-spin" /> {t('Salvataggio…')}</>}
          {saveStatus === 'saved' && <><CheckCircle2 className="w-3 h-3 text-ok" /> {t('Salvato')}</>}
          {saveStatus === 'error' && (
            <>
              <CloudOff className="w-3 h-3" /> {t('Salvataggio non riuscito')}
              <button
                className="ml-1 underline hover:text-white"
                onClick={retrySave}
                title={t('Riprova salvataggio')}
                aria-label={t('Riprova salvataggio')}
              >
                {t('Riprova')}
              </button>
            </>
          )}
        </span>
      </div>

      <ShareDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        projectId={projectId!}
        owner={data.meta.owner}
        sharedWith={data.meta.sharedWith ?? []}
        onSaved={() => { void queryClient.invalidateQueries({ queryKey: ['project', projectId] }) }}
      />

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <nav className="dark panel-dark lg:w-56 shrink-0 border-b lg:border-b-0 lg:border-r border-white/10 flex lg:flex-col overflow-x-auto p-2 gap-1" aria-label={t('Passi del progetto')}>
          {STEPS.map(({ path, label, icon: Icon }) => (
            <NavLink
              key={path}
              to={`/projects/${projectId}/${path}`}
              className={({ isActive }) => cn(
                'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors',
                isActive ? 'bg-white/15 text-white font-medium' : 'text-slate-300 hover:bg-white/10',
              )}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="flex-1">{t(label)}</span>
              {state[path] === 'done' && <CheckCircle2 className="w-4 h-4 text-ok" aria-label={t('completato')} />}
              {state[path] === 'warn' && <AlertTriangle className="w-4 h-4 text-bad" aria-label={t('attenzione')} />}
              {state[path] === 'busy' && <Loader className="w-4 h-4 animate-spin text-ok" aria-label={t('in corso')} />}
              {state[path] === 'todo' && path !== 'files' && <Circle className="w-3.5 h-3.5 text-slate-500" aria-label={t('da fare')} />}
            </NavLink>
          ))}
        </nav>

        <div className="flex-1 min-w-0 h-64 lg:h-auto">
          <ErrorBoundary>
            <ProjectViewport projectId={projectId} />
          </ErrorBoundary>
        </div>

        <div
          className="hidden lg:block w-1 cursor-col-resize bg-black/20 hover:bg-ok/60 focus:bg-ok/60 focus:outline-none transition-colors"
          onMouseDown={() => { dragging.current = true; document.body.style.cursor = 'col-resize' }}
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={t('Ridimensiona pannello proprietà')}
          aria-valuenow={width}
          aria-valuemin={MIN_W}
          aria-valuemax={MAX_W}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') { e.preventDefault(); saveWidth(width + 20) }
            else if (e.key === 'ArrowRight') { e.preventDefault(); saveWidth(width - 20) }
            else if (e.key === 'Home') { e.preventDefault(); saveWidth(MIN_W) }
            else if (e.key === 'End') { e.preventDefault(); saveWidth(MAX_W) }
          }}
        />
        <aside className="dark panel-dark shrink-0 lg:h-auto flex-1 lg:flex-none flex flex-col overflow-hidden" style={{ width: viewportWidth >= 1024 ? width : undefined }}>
          <div className="flex-1 overflow-y-auto">
            <ErrorBoundary>
              <Outlet />
            </ErrorBoundary>
          </div>
          {stepIndex >= 0 && (
            <div className="sticky bottom-0 flex items-center gap-2 border-t border-white/10 bg-panel/95 p-3 backdrop-blur">
              {prevStep ? (
                <Link
                  to={`/projects/${projectId}/${prevStep.path}`}
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/10"
                  title={t('Fase precedente: {label}', { label: t(prevStep.label) })}
                  aria-label={t('Fase precedente: {label}', { label: t(prevStep.label) })}
                >
                  <ChevronLeft className="w-4 h-4" /> {t('Precedente')}
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2.5 py-1.5 text-xs text-slate-400">
                  <ChevronLeft className="w-4 h-4" /> {t('Precedente')}
                </span>
              )}
              <span className="flex-1 text-center text-[11px] text-slate-400">
                {t('Fase {current} di {total}', { current: stepIndex + 1, total: STEPS.length })}
              </span>
              {nextStep ? (
                <Link
                  to={`/projects/${projectId}/${nextStep.path}`}
                  className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                  title={t('Fase successiva: {label}', { label: t(nextStep.label) })}
                  aria-label={t('Fase successiva: {label}', { label: t(nextStep.label) })}
                >
                  {t('Successiva')} <ChevronRight className="w-4 h-4" />
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2.5 py-1.5 text-xs text-slate-400">
                  {t('Successiva')} <ChevronRight className="w-4 h-4" />
                </span>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
