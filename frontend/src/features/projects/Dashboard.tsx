import React, { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { Plus, Search, Filter, Grid, List, RefreshCw } from 'lucide-react'
import { projectsApi } from '@/api/projects'
import { formatApiError } from '@/api/client'
import { Button } from '@/components/ui/Button'
import { ProjectCard } from './ProjectCard'
import { CreateProjectModal } from './CreateProjectModal'
import {
  OnboardingCard,
  QuickActions,
  RecentStrip,
  ResourceMonitorCard,
  RunningRunsCard,
  SystemStatusCard,
  readFavorites,
  writeFavorites,
} from './DashboardPanels'
import { EmptyState } from '@/components/ui/EmptyState'
import { SkeletonLoader } from '@/components/ui/SkeletonLoader'
import { useUIStore } from '@/stores/uiStore'
import { useI18n } from '@/i18n'
import { SOLVERS } from '@/lib/solvers'
import { useMeta } from '@/hooks/useMeta'
import { pollWhileVisible } from '@/lib/polling'

const VIEW_KEY = 'ofw.viewMode'
const SEARCH_DEBOUNCE_MS = 250

export function Dashboard() {
  const { t } = useI18n()
  const metaQ = useMeta()
  const solvers = Array.isArray(metaQ.data?.solvers) && metaQ.data.solvers.length > 0
    ? metaQ.data.solvers
    : SOLVERS
  // I filtri stanno nella query string: un reload o un link condiviso li
  // conserva, senza stato duplicato tra URL e componente.
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const solver = params.get('solver') ?? ''
  const status = params.get('status') ?? ''
  const page = Number(params.get('page') ?? '1') || 1
  const SIZE = 24
  const [searchInput, setSearchInput] = useState(q)
  const [showFilters, setShowFilters] = useState(Boolean(solver || status))
  const [favorites, setFavorites] = useState<string[]>(readFavorites)
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid' } catch { return 'grid' }
  })
  const { createProjectOpen, setCreateProjectOpen } = useUIStore()

  const changeView = (mode: 'grid' | 'list') => {
    setViewMode(mode)
    try { localStorage.setItem(VIEW_KEY, mode) } catch { /* storage negato */ }
  }

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== 'page') next.delete('page')
    setParams(next, { replace: true })
  }

  // la query string cambia da fuori (back/forward, link): riallinea il campo
  useEffect(() => { setSearchInput(q) }, [q])

  // debounce della ricerca (~250 ms): una richiesta dopo N tasti, non una per tasto
  useEffect(() => {
    if (searchInput === q) return
    const timer = setTimeout(() => {
      const next = new URLSearchParams(params)
      if (searchInput) next.set('q', searchInput)
      else next.delete('q')
      next.delete('page')
      setParams(next, { replace: true })
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput])

  const activeFilters = [solver, status].filter(Boolean).length

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['projects', q, solver, status, page],
    queryFn: ({ signal }) => projectsApi.list({ q, solver, status, page, size: SIZE }, signal),
  })

  // Riepilogo per le sezioni in alto: una richiesta sola, aggiornata solo a
  // scheda visibile.
  const summaryQ = useQuery({
    queryKey: ['casesSummary'],
    queryFn: () => projectsApi.summary(),
    refetchInterval: pollWhileVisible(10000),
  })

  const toggleFavorite = (id: string) => {
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      writeFavorites(next)
      return next
    })
  }

  const projects = data?.items || []
  const total = data?.total ?? projects.length
  const totalPages = Math.max(1, Math.ceil(total / SIZE))
  const totalProjects = summaryQ.data?.total ?? total
  const hasProjects = totalProjects > 0
  const showOnboarding = !isLoading && !summaryQ.isLoading && totalProjects === 0 && !q && !solver && !status

  return (
    <div className="p-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-bold">{t('Dashboard')}</h1>
          <p className="text-muted-foreground mt-1">
            {t('Gestisci i tuoi progetti di simulazione CFD')}
          </p>
        </div>

        <Button onClick={() => setCreateProjectOpen(true)} className="gap-2">
          <Plus className="w-4 h-4" />
          {t('Nuovo Progetto')}
        </Button>
      </div>

      {showOnboarding ? (
        <OnboardingCard variant="hero" onNewProject={() => setCreateProjectOpen(true)} />
      ) : (
      <>
      {hasProjects && (
        <>
          <RecentStrip favorites={favorites} onToggleFavorite={toggleFavorite} />
          <div className="grid gap-4 lg:grid-cols-12 mb-6">
            <RunningRunsCard running={summaryQ.data?.running ?? []} loading={summaryQ.isLoading} />
            <QuickActions latestProject={projects[0]} onNewProject={() => setCreateProjectOpen(true)} />
            <SystemStatusCard />
          </div>
          <OnboardingCard variant="compact" onNewProject={() => setCreateProjectOpen(true)} />
        </>
      )}

      {/* Monitoraggio risorse: sezione sempre visibile nella Dashboard */}
      <ResourceMonitorCard />

      {/* Filters */}
      <div className="flex items-center gap-4 mb-6">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            type="text"
            placeholder={t('Cerca progetti...')}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-lg border bg-background focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>

        <Button
          variant={showFilters || activeFilters > 0 ? 'default' : 'outline'}
          size="icon"
          onClick={() => setShowFilters((v) => !v)}
          title={t('Filtri')}
          aria-label={t('Mostra i filtri')}
          aria-expanded={showFilters}
        >
          <span className="relative">
            <Filter className="w-4 h-4" />
            {activeFilters > 0 && (
              <span className="absolute -top-2 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] text-destructive-foreground">
                {activeFilters}
              </span>
            )}
          </span>
        </Button>

        <div className="flex rounded-lg border overflow-hidden">
          <Button
            variant={viewMode === 'grid' ? 'default' : 'ghost'}
            size="icon"
            onClick={() => changeView('grid')}
            aria-label={t('Vista a griglia')}
            aria-pressed={viewMode === 'grid'}
            title={t('Vista a griglia')}
          >
            <Grid className="w-4 h-4" />
          </Button>
          <Button
            variant={viewMode === 'list' ? 'default' : 'ghost'}
            size="icon"
            onClick={() => changeView('list')}
            aria-label={t('Vista a elenco')}
            aria-pressed={viewMode === 'list'}
            title={t('Vista a elenco')}
          >
            <List className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {showFilters && (
        <div className="flex flex-wrap items-center gap-3 mb-6 rounded-lg border bg-card p-3">
          <label className="text-sm text-muted-foreground" htmlFor="filter-solver">{t('Solver')}</label>
          <select
            id="filter-solver"
            value={solver}
            onChange={(e) => setParam('solver', e.target.value)}
            className="rounded-md border bg-background px-2 py-1.5 text-sm"
          >
            <option value="">{t('Tutti')}</option>
            {solvers.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>

          <label className="text-sm text-muted-foreground" htmlFor="filter-status">{t('Stato')}</label>
          <select
            id="filter-status"
            value={status}
            onChange={(e) => setParam('status', e.target.value)}
            className="rounded-md border bg-background px-2 py-1.5 text-sm"
          >
            <option value="">{t('Tutti')}</option>
            <option value="draft">{t('Mai eseguito')}</option>
            <option value="ready">{t('Ha una run')}</option>
          </select>

          {(solver || status) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                const next = new URLSearchParams(params)
                next.delete('solver')
                next.delete('status')
                setParams(next, { replace: true })
              }}
            >
              {t('Azzera filtri')}
            </Button>
          )}
        </div>
      )}

      {/* Content */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[...Array(6)].map((_, i) => (
            <SkeletonLoader key={i} className="h-48" />
          ))}
        </div>
      ) : isError ? (
        <EmptyState
          title={t('Impossibile caricare i progetti')}
          description={formatApiError(error)}
          action={
            <Button onClick={() => refetch()} className="gap-2">
              <RefreshCw className="w-4 h-4" />
              {t('Riprova')}
            </Button>
          }
        />
      ) : projects.length === 0 ? (
        <EmptyState
          title={t('Nessun progetto')}
          description={
            solver || status || q
              ? t('Nessun progetto corrisponde ai filtri. Prova ad azzerarli.')
              : t('Crea il tuo primo progetto di simulazione CFD per iniziare.')
          }
          action={
            <Button onClick={() => setCreateProjectOpen(true)}>
              <Plus className="w-4 h-4 mr-2" />
              {t('Crea Progetto')}
            </Button>
          }
        />
      ) : (
        <div
          className={
            viewMode === 'grid'
              ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6'
              : 'space-y-4'
          }
        >
          {projects.map((project) => (
            <ProjectCard key={project.id} project={project} viewMode={viewMode} />
          ))}
        </div>
      )}

      {total > SIZE && (
        <div className="flex items-center justify-between mt-6">
          <span className="text-sm text-muted-foreground">{t('{shown} di {total}', { shown: projects.length, total })}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setParam('page', String(page - 1))}>{t('Precedente')}</Button>
            <span className="text-sm self-center">{page} / {totalPages}</span>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setParam('page', String(page + 1))}>{t('Successiva')}</Button>
          </div>
        </div>
      )}
      </>
      )}

      {/* Create Modal */}
      <CreateProjectModal
        open={createProjectOpen}
        onOpenChange={setCreateProjectOpen}
      />
    </div>
  )
}
