import { useState } from 'react'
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
import type { Project } from '@/types/project'
import { formatDate } from '@/lib/utils'

interface ProjectCardProps {
  project: Project
  viewMode: 'grid' | 'list'
}

function CardMenu({ project }: { project: Project }) {
  const [open, setOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['projects'] })

  const clone = useMutation({
    mutationFn: () => projectsApi.clone(project.id, `${project.name} (copia)`),
    onSuccess: () => { refresh(); toast({ title: 'Progetto duplicato' }) },
    onError: (e: Error) => toast({ title: 'Duplicazione non riuscita', description: e.message, variant: 'destructive' }),
  })
  const remove = useMutation({
    mutationFn: () => projectsApi.delete(project.id),
    onSuccess: () => { refresh(); toast({ title: 'Progetto eliminato' }) },
    onError: (e: Error) => toast({ title: 'Eliminazione non riuscita', description: e.message, variant: 'destructive' }),
  })

  const stop = (e: React.SyntheticEvent) => { e.preventDefault(); e.stopPropagation() }

  return (
    <div className="relative" onClick={stop}>
      <Button variant="ghost" size="icon" aria-label="Azioni progetto" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { stop(e); setOpen((o) => !o) }}>
        <MoreVertical className="w-4 h-4" />
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-44 rounded-md border bg-card shadow-lg py-1 text-sm" onMouseLeave={() => setOpen(false)}>
          <button role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 hover:bg-accent" onClick={(e) => { stop(e); setOpen(false); clone.mutate() }}>
            <Copy className="w-4 h-4" /> Duplica
          </button>
          <button
            role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-destructive hover:bg-accent"
            onClick={(e) => { stop(e); setOpen(false); setConfirmOpen(true) }}
          >
            <Trash2 className="w-4 h-4" /> Elimina
          </button>
        </div>
      )}
      <ConfirmDialog
        open={confirmOpen}
        title={`Eliminare «${project.name}»?`}
        description="Il progetto e tutti i suoi file vengono rimossi. L'operazione non è reversibile."
        confirmLabel="Elimina progetto"
        destructive
        onConfirm={() => { setConfirmOpen(false); remove.mutate() }}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  )
}

function Thumb({ project, className }: { project: Project; className: string }) {
  const src = useAuthedObjectUrl(project.hasThumbnail ? `/api/files/${project.id}/download/postProcessing/thumb_p.png` : null)
  return src ? (
    <img src={src} alt={`Anteprima dei risultati di ${project.name}`} className={`${className} object-cover`} loading="lazy" />
  ) : (
    <div className={`${className} bg-primary/10 flex items-center justify-center`}><Box className="w-6 h-6 text-primary" /></div>
  )
}

export function ProjectCard({ project, viewMode }: ProjectCardProps) {
  if (viewMode === 'list') {
    return (
      <Link to={`/projects/${project.id}`}>
        <Card className="hover:shadow-md transition-shadow">
          <CardContent className="p-4 flex items-center gap-4">
            <Thumb project={project} className="w-16 h-12 rounded-lg shrink-0" />
            <div className="flex-1 min-w-0">
              <h3 className="font-semibold truncate">{project.name}</h3>
              <p className="text-sm text-muted-foreground truncate">{project.description || project.solver}</p>
            </div>
            <StatusBadge status={project.status} />
            <div className="text-sm text-muted-foreground hidden md:flex items-center gap-2"><Clock className="w-4 h-4" />{formatDate(project.createdAt)}</div>
            <CardMenu project={project} />
          </CardContent>
        </Card>
      </Link>
    )
  }

  return (
    <Link to={`/projects/${project.id}`}>
      <Card className="hover:shadow-md transition-shadow h-full overflow-hidden">
        <Thumb project={project} className="w-full h-32" />
        <CardContent className="p-5">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-semibold text-lg mb-1 line-clamp-1">{project.name}</h3>
            <CardMenu project={project} />
          </div>
          <p className="text-sm text-muted-foreground line-clamp-2 mb-4">{project.description || project.solver}</p>
          <div className="flex items-center justify-between">
            <StatusBadge status={project.status} />
            <span className="text-xs text-muted-foreground flex items-center gap-1"><Clock className="w-3 h-3" />{formatDate(project.createdAt)}</span>
          </div>
        </CardContent>
      </Card>
    </Link>
  )
}
