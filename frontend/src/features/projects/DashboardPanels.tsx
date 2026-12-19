import React from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowRight,
  BookOpen,
  Box,
  Cpu,
  Command,
  Database,
  FolderOpen,
  HardDrive,
  ListChecks,
  Loader2,
  MemoryStick,
  Monitor,
  Play,
  Plus,
  Server,
  Settings,
  Star,
  Thermometer,
  Wifi,
  Zap,
} from 'lucide-react'
import { get } from '@/api/client'
import { projectsApi } from '@/api/projects'
import { Button } from '@/components/ui/Button'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { docsUrl } from '@/components/layout/Topbar'
import { useUIStore } from '@/stores/uiStore'
import { useI18n } from '@/i18n'
import { pollWhileVisible } from '@/lib/polling'
import type { ActiveRun, Project, SystemResources } from '@/types/project'

interface Health {
  status: string
  redis: boolean
  worker?: boolean
  queue?: number | null
  disk?: { free_mb: number; total_mb: number; used_percent: number } | null
}

const FAVORITES_KEY = 'ofw.favoriteProjects'

export function readFavorites(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function writeFavorites(ids: string[]): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(ids))
  } catch {
    // storage negato: i preferiti valgono per questa sessione
  }
}

/** Striscia in cima alla Dashboard: progetti recenti, con i preferiti in testa. */
export function RecentStrip({ favorites, onToggleFavorite }: {
  favorites: string[]
  onToggleFavorite: (id: string) => void
}) {
  const { t } = useI18n()
  const { data, isLoading } = useQuery({
    queryKey: ['projects', 'recent'],
    queryFn: ({ signal }) => projectsApi.list({ page: 1, size: 6 }, signal),
  })
  if (isLoading || !data || data.items.length === 0) return null

  const favoriteSet = new Set(favorites)
  const recent = [...data.items].sort(
    (a, b) => Number(favoriteSet.has(b.id)) - Number(favoriteSet.has(a.id)),
  )

  return (
    <section className="mb-6" aria-label={t('Progetti recenti')}>
      <div className="flex items-baseline justify-between mb-3">
        <h2 className="text-sm font-medium text-muted-foreground">{t('Progetti recenti')}</h2>
        <Link to="/projects" className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
          {t('Tutti i progetti')} <ArrowRight className="w-3 h-3" />
        </Link>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2 -mx-1 px-1">
        {recent.map((project) => {
          const favorite = favoriteSet.has(project.id)
          return (
            <div
              key={project.id}
              className="relative shrink-0 w-60 rounded-xl border bg-card p-4 pr-10 transition-colors hover:border-primary/40 focus-within:border-primary/40"
            >
              <Link to={`/projects/${project.id}`} className="block min-w-0 focus:outline-none">
                <div className="flex items-center gap-2 text-xs text-muted-foreground mb-2">
                  <Box className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{project.solver}</span>
                </div>
                <p className="font-medium truncate">{project.name}</p>
                <div className="mt-3">
                  <StatusBadge status={project.status === 'ready' ? 'ready' : 'draft'} />
                </div>
              </Link>
              <button
                type="button"
                onClick={() => onToggleFavorite(project.id)}
                aria-pressed={favorite}
                aria-label={favorite
                  ? t('Rimuovi {name} dai preferiti', { name: project.name })
                  : t('Aggiungi {name} ai preferiti', { name: project.name })}
                title={favorite ? t('Rimuovi dai preferiti') : t('Aggiungi ai preferiti')}
                className="absolute top-3 right-3 rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Star className={`w-4 h-4 ${favorite ? 'fill-current text-primary' : ''}`} />
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** Run in corso di tutti i progetti visibili, con collegamento al monitoraggio. */
export function RunningRunsCard({ running, loading }: { running: ActiveRun[]; loading: boolean }) {
  const { t } = useI18n()
  return (
    <section className="rounded-xl border bg-card p-5 lg:col-span-5" aria-label={t('Run in corso')}>
      <div className="flex items-center justify-between mb-4">
        <h2 className="flex items-center gap-2 font-semibold">
          <Activity className="w-4 h-4 text-primary" />
          {t('Run in corso')}
        </h2>
        {running.length > 0 && (
          <span className="rounded-full bg-primary/10 text-primary px-2 py-0.5 text-xs font-medium">
            {running.length}
          </span>
        )}
      </div>
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" /> {t('Lettura dello stato…')}
        </p>
      ) : running.length === 0 ? (
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <Play className="w-4 h-4 shrink-0" />
          <span>{t('Nessuna run in corso. Avvia una simulazione da un progetto.')}</span>
        </div>
      ) : (
        <ul className="space-y-2">
          {running.map((run) => (
            <li key={run.run_id}>
              <Link
                to={`/projects/${run.case_id}/runs`}
                className="flex items-center justify-between gap-3 rounded-lg border border-transparent px-2 py-2 -mx-2 hover:bg-accent hover:border-border transition-colors"
              >
                <div className="min-w-0">
                  <p className="font-medium truncate">{run.case_name}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {run.kind === 'mesh' ? t('Generazione mesh') : t('Simulazione')}
                    {run.step ? ` · ${run.step}` : ''}
                  </p>
                </div>
                <StatusBadge status={run.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Azioni frequenti: crea, cerca, carica geometria, apri la guida. */
export function QuickActions({ latestProject, onNewProject }: {
  latestProject?: Project
  onNewProject: () => void
}) {
  const { t, language } = useI18n()
  const setCommandPalette = useUIStore((s) => s.setCommandPalette)
  const actions = [
    {
      icon: Plus,
      label: t('Nuovo progetto'),
      hint: t('Scegli un template e parti da zero'),
      onClick: onNewProject,
    },
    {
      icon: Command,
      label: t('Cerca comandi'),
      hint: t('Apri un progetto o una pagina con la tastiera'),
      onClick: () => setCommandPalette(true),
    },
    ...(latestProject
      ? [{
          icon: FolderOpen,
          label: t('Carica geometria'),
          hint: t('Nel progetto {name}', { name: latestProject.name }),
          to: `/projects/${latestProject.id}/geometry`,
        }]
      : []),
    {
      icon: BookOpen,
      label: t('Guida utente'),
      hint: t('Setup, mesh e simulazione'),
      href: docsUrl(language),
    },
  ]

  const body = (
    <>
      <h2 className="font-semibold mb-4">{t('Azioni rapide')}</h2>
      <div className="grid sm:grid-cols-2 gap-2">
        {actions.map((action) => {
          const content = (
            <>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <action.icon className="w-4 h-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{action.label}</span>
                <span className="block text-xs text-muted-foreground line-clamp-1">{action.hint}</span>
              </span>
            </>
          )
          const cls = 'flex items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
          if ('to' in action && action.to) return <Link key={action.label} to={action.to} className={cls}>{content}</Link>
          if ('href' in action && action.href) {
            return (
              <a key={action.label} href={action.href} target="_blank" rel="noreferrer" className={cls}>
                {content}
              </a>
            )
          }
          return <button key={action.label} type="button" onClick={action.onClick} className={cls}>{content}</button>
        })}
      </div>
    </>
  )

  return (
    <section className="rounded-xl border bg-card p-5 lg:col-span-4" aria-label={t('Azioni rapide')}>
      {body}
    </section>
  )
}

/** Stato del server in formato compatto: API, Redis, worker, coda e disco. */
export function SystemStatusCard() {
  const { t } = useI18n()
  const { data, isLoading } = useQuery({
    queryKey: ['health'],
    queryFn: () => get<Health>('/health'),
    refetchInterval: () => (typeof document !== 'undefined' && document.hidden ? false : 30000),
    retry: 1,
  })

  const dot = (ok: boolean) => (
    <span className={`inline-block h-2 w-2 rounded-full ${ok ? 'bg-ok-strong' : 'bg-bad-strong'}`} />
  )
  const disk = data?.disk
  return (
    <section className="rounded-xl border bg-card p-5 lg:col-span-3" aria-label={t('Stato del sistema')}>
      <div className="flex items-center justify-between mb-4">
        <h2 className="font-semibold">{t('Stato del sistema')}</h2>
        <Link
          to="/settings"
          aria-label={t('Apri le impostazioni')}
          title={t('Apri le impostazioni')}
          className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Settings className="w-4 h-4" />
        </Link>
      </div>
      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t('Lettura dello stato…')}</p>
      ) : !data ? (
        <p className="text-sm text-bad-strong">{t('Stato non disponibile')}</p>
      ) : (
        <dl className="space-y-2.5 text-sm">
          <div className="flex items-center justify-between gap-2">
            <dt className="flex items-center gap-2 text-muted-foreground"><Wifi className="w-3.5 h-3.5" />API</dt>
            <dd className="flex items-center gap-2 font-medium">{dot(true)}{t('Attiva')}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="flex items-center gap-2 text-muted-foreground"><Database className="w-3.5 h-3.5" />Redis</dt>
            <dd className="flex items-center gap-2 font-medium">{dot(data.redis)}{data.redis ? t('Attivo') : t('Assente')}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="flex items-center gap-2 text-muted-foreground"><Server className="w-3.5 h-3.5" />Worker</dt>
            <dd className="flex items-center gap-2 font-medium">{dot(Boolean(data.worker))}{data.worker ? t('Attivo') : t('Fermo')}</dd>
          </div>
          {typeof data.queue === 'number' && (
            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-2 text-muted-foreground"><ListChecks className="w-3.5 h-3.5" />{t('In coda')}</dt>
              <dd className="font-medium">{data.queue}</dd>
            </div>
          )}
          {disk && (
            <div className="flex items-center justify-between gap-2">
              <dt className="flex items-center gap-2 text-muted-foreground"><HardDrive className="w-3.5 h-3.5" />{t('Disco')}</dt>
              <dd className="font-medium">{disk.used_percent}%</dd>
            </div>
          )}
        </dl>
      )}
    </section>
  )
}

/** Monitoraggio risorse della macchina: CPU (core e package), RAM, GPU e disco.
 *
 * I valori sono letti dal backend da /proc e /sys (e nvidia-smi per le GPU);
 * quello che il sistema non espone (es. potenza o temperatura) resta "—". */
export function ResourceMonitorCard() {
  const { t } = useI18n()
  const { data, isLoading } = useQuery({
    queryKey: ['resources'],
    queryFn: () => get<SystemResources>('/meta/resources'),
    refetchInterval: pollWhileVisible(5000),
    retry: 1,
  })

  const pct = (v?: number | null) => (v == null ? '—' : `${v.toFixed(1)}%`)
  const gb = (mb?: number | null) => (mb == null ? '—' : `${(mb / 1024).toFixed(1)} GB`)
  const temp = (c?: number | null) => (c == null ? '—' : `${c.toFixed(1)} °C`)
  const power = (w?: number | null) => (w == null ? '—' : `${w.toFixed(1)} W`)

  const bar = (value?: number | null, label?: string) => {
    const clamped = Math.max(0, Math.min(100, value ?? 0))
    return (
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(clamped)}
        aria-label={label}
      >
        <div
          className={`h-full rounded-full transition-all ${clamped > 85 ? 'bg-bad-strong' : clamped > 60 ? 'bg-amber-500' : 'bg-primary'}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    )
  }

  const cpu = data?.cpu
  const memory = data?.memory
  const disk = data?.disk

  return (
    <section className="rounded-xl border bg-card p-5 mb-6" aria-label={t('Monitoraggio risorse')}>
      <div className="flex items-center justify-between mb-4">
        <h2 className="flex items-center gap-2 font-semibold">
          <Activity className="w-4 h-4 text-primary" />
          {t('Risorse')}
        </h2>
        {data?.timestamp && (
          <span className="text-xs text-muted-foreground">{data.timestamp.replace('T', ' ').replace('Z', '')}</span>
        )}
      </div>

      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" /> {t('Lettura risorse…')}
        </p>
      ) : !data || !cpu ? (
        <p className="text-sm text-bad-strong">{t('Risorse non disponibili')}</p>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* CPU */}
          <div role="group" aria-label={t('Uso CPU')}>
            <div className="flex items-baseline justify-between mb-2">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <Cpu className="w-3.5 h-3.5 text-muted-foreground" /> CPU
              </h3>
              <span className="text-2xl font-semibold tabular-nums">{pct(cpu.total_percent)}</span>
            </div>
            {bar(cpu.total_percent, t('Uso CPU'))}
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>{cpu.core_count} core · {cpu.physical_cpus} CPU</span>
              <span className="inline-flex items-center gap-1">
                <Thermometer className="w-3 h-3" /> {t('Temperatura')} {temp(cpu.temperature_c)}
              </span>
              <span className="inline-flex items-center gap-1">
                <Zap className="w-3 h-3" /> {t('Potenza')} {power(cpu.power_w)}
              </span>
            </div>
            <div className="mt-3 space-y-2">
              {cpu.packages.map((pkg) => (
                <div key={pkg.id}>
                  {cpu.packages.length > 1 && (
                    <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{t('Package {n}', { n: pkg.id })}</span>
                      <span className="tabular-nums">
                        {pct(pkg.percent)}
                        {pkg.temperature_c != null ? ` · ${temp(pkg.temperature_c)}` : ''}
                        {pkg.power_w != null ? ` · ${power(pkg.power_w)}` : ''}
                      </span>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1">
                    {pkg.cores.map((core) => (
                      <div
                        key={core.id}
                        role="img"
                        title={`${t('Core {n}', { n: core.id })}: ${pct(core.percent)}`}
                        aria-label={`${t('Core {n}', { n: core.id })}: ${pct(core.percent)}`}
                        className="h-4 flex-1 min-w-3 rounded-sm bg-muted overflow-hidden"
                      >
                        <div
                          className="w-full rounded-sm bg-primary/70"
                          style={{ height: `${Math.max(4, Math.min(100, core.percent ?? 0))}%`, marginTop: 'auto' }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* RAM + Disco */}
          <div className="space-y-4">
            <div role="group" aria-label={t('Memoria')}>
              <div className="flex items-baseline justify-between mb-2">
                <h3 className="flex items-center gap-2 text-sm font-medium">
                  <MemoryStick className="w-3.5 h-3.5 text-muted-foreground" /> {t('Memoria')}
                </h3>
                <span className="text-2xl font-semibold tabular-nums">{pct(memory?.percent)}</span>
              </div>
              {bar(memory?.percent, t('Memoria'))}
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>{gb(memory?.used_mb)} / {gb(memory?.total_mb)}</span>
                {memory?.swap_total_mb ? (
                  <span>{t('Swap')}: {gb(memory.swap_used_mb)} / {gb(memory.swap_total_mb)}</span>
                ) : null}
                {memory?.temperature_c != null && (
                  <span className="inline-flex items-center gap-1">
                    <Thermometer className="w-3 h-3" /> {temp(memory.temperature_c)}
                  </span>
                )}
              </div>
            </div>

            {disk && (
              <div role="group" aria-label={t('Disco')}>
                <div className="flex items-baseline justify-between mb-2">
                  <h3 className="flex items-center gap-2 text-sm font-medium">
                    <HardDrive className="w-3.5 h-3.5 text-muted-foreground" /> {t('Disco')}
                  </h3>
                  <span className="text-lg font-semibold tabular-nums">{pct(disk.used_percent)}</span>
                </div>
                {bar(disk.used_percent, t('Disco'))}
                <p className="mt-2 text-xs text-muted-foreground">
                  {gb(disk.total_mb - disk.free_mb)} / {gb(disk.total_mb)} · {t('Libero')} {gb(disk.free_mb)}
                </p>
              </div>
            )}
          </div>

          {/* GPU */}
          <div className="lg:col-span-2" role="group" aria-label={t('GPU')}>
            <h3 className="flex items-center gap-2 text-sm font-medium mb-2">
              <Monitor className="w-3.5 h-3.5 text-muted-foreground" /> {t('GPU')}
            </h3>
            {data.gpus.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('Nessuna GPU rilevata')}</p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {data.gpus.map((gpu) => (
                  <div key={`${gpu.kind ?? 'gpu'}-${gpu.index}`} className="rounded-lg border p-3">
                    <div className="mb-2 flex items-baseline justify-between gap-2">
                      <span className="text-sm font-medium truncate">{gpu.name}</span>
                      <span className="text-lg font-semibold tabular-nums">{pct(gpu.utilization_percent)}</span>
                    </div>
                    {bar(gpu.utilization_percent, `${gpu.name} ${t('Uso')}`)}
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>{t('VRAM')}: {gpu.memory_used_mb == null ? '—' : `${Math.round(gpu.memory_used_mb)}`} / {gpu.memory_total_mb == null ? '—' : `${Math.round(gpu.memory_total_mb)}`} MB</span>
                      <span className="inline-flex items-center gap-1">
                        <Thermometer className="w-3 h-3" /> {temp(gpu.temperature_c)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Zap className="w-3 h-3" /> {power(gpu.power_w)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

/** Percorso in tre passi: grande quando non c'è nessun progetto, striscia sottile altrimenti. */
export function OnboardingCard({ variant, onNewProject }: {
  variant: 'hero' | 'compact'
  onNewProject: () => void
}) {
  const { t, language } = useI18n()
  const steps = [
    { title: t('Crea un progetto'), body: t('Scegli un template: flusso interno, aerodinamica, scambio termico o personalizzato.') },
    { title: t('Carica la geometria'), body: t('Trascina un file STL e controllalo nel viewport 3D.') },
    { title: t('Mesh e simulazione'), body: t('Genera la mesh, avvia la run e segui i risultati.') },
  ]

  if (variant === 'compact') {
    return (
      <section className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm" aria-label={t('Percorso rapido')}>
        <span className="flex items-center gap-2 font-medium">
          <ListChecks className="w-4 h-4 text-primary" />
          {t('Percorso rapido')}
        </span>
        <span className="text-muted-foreground">
          {t('Crea progetto, carica la geometria, genera la mesh e avvia la simulazione.')}
        </span>
        <a
          href={docsUrl(language)}
          target="_blank"
          rel="noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-primary hover:underline"
        >
          {t('Guida utente')} <ArrowRight className="w-3.5 h-3.5" />
        </a>
      </section>
    )
  }

  return (
    <section className="mb-8 rounded-2xl bg-primary/[0.06] p-1.5 ring-1 ring-primary/10" aria-label={t('Prima simulazione')}>
      <div className="rounded-xl border bg-card px-6 py-10 sm:px-10 sm:py-12">
        <p className="text-sm text-muted-foreground mb-3">{t('Prima simulazione')}</p>
        <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight max-w-2xl text-balance">
          {t('Dalla geometria ai risultati, in tre passi.')}
        </h2>
        <p className="mt-4 max-w-xl text-muted-foreground">
          {t('Crea un progetto, carica il tuo STL e lascia che OpenFOAM faccia il resto. Puoi seguire mesh e solver dal vivo.')}
        </p>

        <ol className="mt-10 grid gap-6 sm:grid-cols-3">
          {steps.map((step, index) => (
            <li key={step.title} className="flex gap-4">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-background text-sm font-medium">
                {index + 1}
              </span>
              <div>
                <h3 className="font-medium">{step.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-10 flex flex-wrap items-center gap-3">
          <Button onClick={onNewProject} className="gap-2">
            <Plus className="w-4 h-4" /> {t('Crea il tuo primo progetto')}
          </Button>
          <a
            href={docsUrl(language)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-md border px-4 h-10 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <BookOpen className="w-4 h-4" /> {t('Apri la guida')}
          </a>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          {t('Incluso un cubo di esempio: examples/cubo.stl nel repository.')}
        </p>
      </div>
    </section>
  )
}
