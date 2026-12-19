import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { MoreVertical, Copy, Trash2, Clock, Box } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent } from '@/components/ui/Card'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { projectsApi } from '@/api/projects'
import { useAuthedObjectUrl } from '@/hooks/useAuthedUrl'
import { useToast } from '@/hooks/useToast'
import { useAuthStore } from '@/stores/authStore'
import { useI18n } from '@/i18n'
import type { Project } from '@/types/project'
import { formatDate } from '@/lib/utils'

interface ProjectCardProps {
  project: Project
  viewMode: 'grid' | 'list'
}

function CardMenu({ project }: { project: Project }) {
  const { t } = useI18n()
  const { username, role } = useAuthStore()
  const [open, setOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['projects'] })
    queryClient.invalidateQueries({ queryKey: ['casesSummary'] })
  }

  // Un utente condiviso (non proprietario, non admin) non vede Elimina.
  const canDelete = !project.owner || !username || role === 'admin' || username === project.owner

  const clone = useMutation({
    mutationFn: () => projectsApi.clone(project.id, `${project.name} (copia)`),
    onSuccess: () => { refresh(); toast({ title: t('Progetto duplicato') }) },
    onError: (e: Error) => toast({ title: t('Duplicazione non riuscita'), description: e.message, variant: 'destructive' }),
  })
  const remove = useMutation({
    mutationFn: () => projectsApi.delete(project.id),
    onSuccess: () => { refresh(); toast({ title: t('Progetto eliminato') }) },
    onError: (e: Error) => toast({ title: t('Eliminazione non riuscita'), description: e.message, variant: 'destructive' }),
  })

  useEffect(() => {
    if (!open) return
    const onDocDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node) && !triggerRef.current?.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocDown)
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    return () => document.removeEventListener('mousedown', onDocDown)
  }, [open])

  const stop = (e: React.SyntheticEvent) => { e.preventDefault(); e.stopPropagation() }

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
    const index = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      items[(index + 1) % items.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      items[(index - 1 + items.length) % items.length]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      items[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      items[items.length - 1]?.focus()
    }
  }

  return (
    <div className="relative" onClick={stop}>
      <Button
        ref={triggerRef}
        variant="ghost"
        size="icon"
        aria-label={t('Azioni progetto')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => { stop(e); setOpen((o) => !o) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true) }
        }}
      >
        <MoreVertical className="w-4 h-4" />
      </Button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={t('Azioni progetto')}
          className="absolute right-0 z-20 mt-1 w-44 rounded-md border bg-card shadow-lg py-1 text-sm"
          onMouseLeave={() => setOpen(false)}
          onKeyDown={onMenuKeyDown}
        >
          <button role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 hover:bg-accent" onClick={(e) => { stop(e); setOpen(false); clone.mutate() }}>
            <Copy className="w-4 h-4" /> {t('Duplica')}
          </button>
          {canDelete && (
            <button
              role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-destructive hover:bg-accent"
              onClick={(e) => { stop(e); setOpen(false); setConfirmOpen(true) }}
            >
              <Trash2 className="w-4 h-4" /> {t('Elimina')}
            </button>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirmOpen}
        title={t('Eliminare «{name}»?', { name: project.name })}
        description={t('Il progetto e tutti i suoi file vengono rimossi. L\'operazione non è reversibile.')}
        confirmLabel={t('Elimina progetto')}
        destructive
        onConfirm={() => { setConfirmOpen(false); remove.mutate() }}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  )
}

function Thumb({ project, className }: { project: Project; className: string }) {
  const { t } = useI18n()
  const src = useAuthedObjectUrl(project.hasThumbnail ? `/api/files/${project.id}/download/postProcessing/thumb_p.png` : null)
  return src ? (
    <img src={src} alt={t('Anteprima dei risultati di {name}', { name: project.name })} className={`${className} object-cover`} loading="lazy" />
  ) : (
    <div className={`${className} bg-primary/10 flex items-center justify-center`}><Box className="w-6 h-6 text-primary" /></div>
  )
}

export function ProjectCard({ project, viewMode }: ProjectCardProps) {
  if (viewMode === 'list') {
    return (
      <Card className="relative hover:shadow-md transition-shadow">
        <CardContent className="p-4 flex items-center gap-4">
          <Link to={`/projects/${project.id}`} className="flex items-center gap-4 flex-1 min-w-0">
            <Thumb project={project} className="w-16 h-12 rounded-lg shrink-0" />
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold truncate">{project.name}</h3>
              <p className="text-sm text-muted-foreground truncate">{project.description || project.solver}</p>
            </div>
            <StatusBadge status={project.status} />
            <div className="text-sm text-muted-foreground hidden md:flex items-center gap-2"><Clock className="w-4 h-4" />{formatDate(project.createdAt)}</div>
          </Link>
          <CardMenu project={project} />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="relative hover:shadow-md transition-shadow h-full overflow-hidden">
      <Link to={`/projects/${project.id}`} className="block">
        <Thumb project={project} className="w-full h-32" />
        <CardContent className="p-5">
          <h3 className="font-semibold text-lg mb-1 line-clamp-1 pr-10">{project.name}</h3>
          <p className="text-sm text-muted-foreground line-clamp-2 mb-4">{project.description || project.solver}</p>
          <div className="flex items-center justify-between">
            <StatusBadge status={project.status} />
            <span className="text-xs text-muted-foreground flex items-center gap-1"><Clock className="w-3 h-3" />{formatDate(project.createdAt)}</span>
          </div>
        </CardContent>
      </Link>
      <div className="absolute top-3 right-3">
        <CardMenu project={project} />
      </div>
    </Card>
  )
}
