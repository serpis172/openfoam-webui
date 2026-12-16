import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowLeft, BarChart3, Box, CheckCircle2, Circle, CloudOff, FolderOpen, Grid, Layers, Loader, Play, Share2, Wind,
} from 'lucide-react'
import { projectsApi } from '@/api/projects'
import { meshApi } from '@/api/mesh'
import { runsApi } from '@/api/runs'
import { useProjectStore } from '@/stores/projectStore'
import { useWizardStore } from '@/stores/wizardStore'
import { useProjectPersistence } from '@/hooks/useProjectPersistence'
import { ProjectViewport } from '@/components/viewport/ProjectViewport'
import { formatApiError } from '@/api/client'
import { useToast } from '@/hooks/useToast'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { pollWhileVisible } from '@/lib/polling'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { useAuthStore } from '@/stores/authStore'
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
 * viewport 3D persistente (centro), proprieta' del passo corrente (destra).
 * Il fetch del progetto e il caricamento dello stato UI avvengono una volta. */
export function ProjectLayout() {
  const { projectId } = useParams<{ projectId: string }>()
  const setCurrentProject = useProjectStore((s) => s.setCurrentProject)
  const { toast } = useToast()
  const { t } = useI18n()
  const { role, username } = useAuthStore()
  const [shareOpen, setShareOpen] = useState(false)
  const queryClient = useQueryClient()
  const saveStatus = useProjectPersistence(projectId)
  const hydrated = useWizardStore((s) => s.hydrated)
  const geometryFileName = useWizardStore((s) => s.geometryFileName)
  const bcCount = useWizardStore((s) => s.boundaryConditions.length)
  const solver = useWizardStore((s) => s.physicsConfig.solver)
  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState('')

  const [width, setWidth] = useState(() => Number(localStorage.getItem('ofw.propsWidth')) || 460)
  // La larghezza del pannello deve seguire la finestra: prima si leggeva
  // window.innerWidth solo al render, quindi dopo un resize restava ferma.
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  const dragging = useRef(false)

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const { data, isLoading, isError } = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => projectsApi.get(projectId!),
    enabled: !!projectId,
  })
  const meshQ = useQuery({ queryKey: ['meshReport', projectId], queryFn: () => meshApi.report(projectId!), enabled: !!projectId })
  const runsQ = useQuery({
    queryKey: ['runs', projectId], queryFn: () => runsApi.list(projectId!), enabled: !!projectId,
    refetchInterval: pollWhileVisible((q) => ((q.state.data as any[] | undefined)?.some((r) => !['completed', 'failed', 'cancelled'].includes(r.status)) ? 3000 : 10000)),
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
  if (isLoading || !hydrated) {
    return <div className="flex items-center justify-center h-full gap-2 text-muted-foreground"><Loader className="w-5 h-5 animate-spin" /> {t('Caricamento progetto…')}</div>
  }
  if (isError || !data?.meta) return <Navigate to="/projects" replace />

  const lastRun = runsQ.data?.[0]
  const state: Record<string, StepState> = {
    geometry: geometryFileName ? 'done' : 'todo',
    mesh: meshQ.data?.status === 'ready' ? (meshQ.data.valid === false ? 'warn' : 'done') : 'todo',
    physics: solver !== 'simpleFoam' ? 'done' : 'todo',
    'boundary-conditions': bcCount > 0 ? 'done' : 'todo',
    runs: !lastRun ? 'todo' : ['queued', 'preparing', 'meshing', 'running', 'postprocessing'].includes(lastRun.status) ? 'busy' : lastRun.status === 'completed' ? 'done' : 'warn',
    results: lastRun?.status === 'completed' ? 'done' : 'todo',
    files: 'todo',
  }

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
                  // 409 (job in corso) o 500: senza messaggio il nome tornava
                  // vecchio al reload senza spiegazione.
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
          {saveStatus === 'error' && <><CloudOff className="w-3 h-3" /> {t('Salvataggio non riuscito')}</>}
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

        <div className="flex-1 min-w-0 h-64 lg:h-auto"><ProjectViewport projectId={projectId} /></div>

        <div
          className="hidden lg:block w-1 cursor-col-resize bg-black/20 hover:bg-ok/60 transition-colors"
          onMouseDown={() => { dragging.current = true; document.body.style.cursor = 'col-resize' }}
          role="separator" aria-orientation="vertical" aria-label={t('Ridimensiona pannello proprietà')}
        />
        <aside className="dark panel-dark shrink-0 overflow-y-auto lg:h-auto flex-1 lg:flex-none" style={{ width: viewportWidth >= 1024 ? width : undefined }}>
          <ErrorBoundary>
            <Outlet />
          </ErrorBoundary>
        </aside>
      </div>
    </div>
  )
}
