import React, { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { Plus, Search, Filter, Grid, List, RefreshCw } from 'lucide-react'
import { projectsApi } from '@/api/projects'
import { formatApiError } from '@/api/client'
import { Button } from '@/components/ui/Button'
import { ProjectCard } from './ProjectCard'
import { CreateProjectModal } from './CreateProjectModal'
import { EmptyState } from '@/components/ui/EmptyState'
import { SkeletonLoader } from '@/components/ui/SkeletonLoader'

// Deve restare allineato a ALLOWED_SOLVERS in backend/app/models.py.
const SOLVERS = [
  'simpleFoam',
  'pimpleFoam',
  'pisoFoam',
  'icoFoam',
  'rhoSimpleFoam',
  'rhoPimpleFoam',
  'buoyantSimpleFoam',
  'buoyantPimpleFoam',
]

export function Dashboard() {
  // I filtri stanno nella query string: un reload o un link condiviso li
  // conserva, senza stato duplicato tra URL e componente.
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const solver = params.get('solver') ?? ''
  const status = params.get('status') ?? ''
  const page = Number(params.get('page') ?? '1') || 1
  const SIZE = 24
  const [showFilters, setShowFilters] = useState(Boolean(solver || status))
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')
  const [createModalOpen, setCreateModalOpen] = useState(false)

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== 'page') next.delete('page')
    setParams(next, { replace: true })
  }

  const activeFilters = [solver, status].filter(Boolean).length

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['projects', q, solver, status, page],
    queryFn: () => projectsApi.list({ q, solver, status, page, size: SIZE }),
  })

  const projects = data?.items || []
  const total = data?.total ?? projects.length
  const totalPages = Math.max(1, Math.ceil(total / SIZE))

  return (
    <div className="p-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-bold">Dashboard</h1>
          <p className="text-muted-foreground mt-1">
            Gestisci i tuoi progetti di simulazione CFD
          </p>
        </div>

        <Button onClick={() => setCreateModalOpen(true)} className="gap-2">
          <Plus className="w-4 h-4" />
          Nuovo Progetto
        </Button>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-4 mb-6">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            type="text"
            placeholder="Cerca progetti..."
            value={q}
            onChange={(e) => setParam('q', e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-lg border bg-background focus:outline-none focus:ring-2 focus:ring-primary"
          />
        </div>

        <Button
          variant={showFilters || activeFilters > 0 ? 'default' : 'outline'}
          size="icon"
          onClick={() => setShowFilters((v) => !v)}
          title="Filtri"
          aria-label="Mostra i filtri"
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
            onClick={() => setViewMode('grid')}
            aria-label="Vista a griglia"
            aria-pressed={viewMode === 'grid'}
            title="Vista a griglia"
          >
            <Grid className="w-4 h-4" />
          </Button>
          <Button
            variant={viewMode === 'list' ? 'default' : 'ghost'}
            size="icon"
            onClick={() => setViewMode('list')}
            aria-label="Vista a elenco"
            aria-pressed={viewMode === 'list'}
            title="Vista a elenco"
          >
            <List className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {showFilters && (
        <div className="flex flex-wrap items-center gap-3 mb-6 rounded-lg border bg-card p-3">
          <label className="text-sm text-muted-foreground" htmlFor="filter-solver">Solver</label>
          <select
            id="filter-solver"
            value={solver}
            onChange={(e) => setParam('solver', e.target.value)}
            className="rounded-md border bg-background px-2 py-1.5 text-sm"
          >
            <option value="">Tutti</option>
            {SOLVERS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>

          <label className="text-sm text-muted-foreground" htmlFor="filter-status">Stato</label>
          <select
            id="filter-status"
            value={status}
            onChange={(e) => setParam('status', e.target.value)}
            className="rounded-md border bg-background px-2 py-1.5 text-sm"
          >
            <option value="">Tutti</option>
            <option value="draft">Mai eseguito</option>
            <option value="ready">Ha una run</option>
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
              Azzera filtri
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
          title="Impossibile caricare i progetti"
          description={formatApiError(error)}
          action={
            <Button onClick={() => refetch()} className="gap-2">
              <RefreshCw className="w-4 h-4" />
              Riprova
            </Button>
          }
        />
      ) : projects.length === 0 ? (
        <EmptyState
          title="Nessun progetto"
          description={
            solver || status || q
              ? 'Nessun progetto corrisponde ai filtri. Prova ad azzerarli.'
              : 'Crea il tuo primo progetto di simulazione CFD per iniziare.'
          }
          action={
            <Button onClick={() => setCreateModalOpen(true)}>
              <Plus className="w-4 h-4 mr-2" />
              Crea Progetto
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
          <span className="text-sm text-muted-foreground">{projects.length} di {total}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setParam('page', String(page - 1))}>Precedente</Button>
            <span className="text-sm self-center">{page} / {totalPages}</span>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setParam('page', String(page + 1))}>Successiva</Button>
          </div>
        </div>
      )}

      {/* Create Modal */}
      <CreateProjectModal
        open={createModalOpen}
        onOpenChange={setCreateModalOpen}
      />
    </div>
  )
}
