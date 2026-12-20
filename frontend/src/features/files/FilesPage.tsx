import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Download, FileText, Loader, Save, Search, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { filesApi } from '@/api/files'
import { downloadBlob, formatApiError } from '@/api/client'
import { encodePathSegments } from '@/lib/utils'
import { useToast } from '@/hooks/useToast'
import { useI18n } from '@/i18n'

const BINARY = /\.(vtu|vtk|vtp|vtm|glb|gltf|png|jpg|zip|stl|obj|gz|bin)$/i
const EDIT_LIMIT = 1_000_000
const PAGE_SIZE = 50

/** Esplora e modifica i dizionari del caso (controlDict, fvSchemes, ...).
 * Editor testuale semplice: nessuna dipendenza da CDN, funziona offline. */
export function FilesPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const { toast } = useToast()
  const { t } = useI18n()
  const [filter, setFilter] = useState('')
  const [shown, setShown] = useState(PAGE_SIZE)
  const [selected, setSelected] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [original, setOriginal] = useState('')
  const [pendingOpen, setPendingOpen] = useState<{ path: string; size: number } | null>(null)

  // Le cartelle pesanti (VTK, processori MPI) le scarta il backend: prima
  // arrivavano tutte al browser per essere filtrate qui.
  const list = useQuery({
    queryKey: ['files', projectId],
    queryFn: () => filesApi.list(projectId, '', 'VTK,processor'),
    enabled: !!projectId,
  })

  const files = useMemo(
    () => (list.data?.files ?? [])
      .filter((f) => !f.path.startsWith('VTK/') && !f.path.includes('/.original/') && !/^processor\d+\//.test(f.path))
      .filter((f) => f.path.toLowerCase().includes(filter.toLowerCase())),
    [list.data, filter],
  )
  // elenco a pagine: un caso con molti log non monta centinaia di righe
  const visible = files.slice(0, shown)

  const file = useQuery({
    queryKey: ['file', projectId, selected],
    queryFn: () => filesApi.readText(projectId, selected!),
    enabled: !!selected,
    retry: false,
  })

  useEffect(() => {
    if (file.data) { setDraft(file.data.content); setOriginal(file.data.content) }
  }, [file.data])

  const save = useMutation({
    mutationFn: () => filesApi.saveText(projectId, selected!, draft),
    onSuccess: () => { setOriginal(draft); toast({ title: t('File salvato'), description: selected ?? '' }) },
    onError: (e: Error) => toast({ title: t('Salvataggio non riuscito'), description: e.message, variant: 'destructive' }),
  })

  const dirty = draft !== original
  const show = (path: string, size: number) => {
    setSelected(BINARY.test(path) || size > EDIT_LIMIT ? null : path)
    if (BINARY.test(path) || size > EDIT_LIMIT) {
      toast({ title: t('File non modificabile qui'), description: t('File binario o troppo grande: scaricalo.') })
    }
  }
  const open = (path: string, size: number) => {
    if (dirty) {
      setPendingOpen({ path, size })
      return
    }
    show(path, size)
  }

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">{t('File del caso')}</h2>
          <p className="text-sm text-muted-foreground">{t('Ispeziona e modifica i dizionari OpenFOAM. Le modifiche manuali vengono sovrascritte se salvi di nuovo la configurazione da Mesh/Fisica.')}</p>
        </div>
        <Button variant="outline" className="gap-2 shrink-0" onClick={() => filesApi.downloadAll(projectId)}><Download className="w-4 h-4" /> ZIP</Button>
      </div>

      <div className="relative">
        <Search className="absolute left-2.5 top-2.5 w-4 h-4 text-muted-foreground" />
        <input value={filter} onChange={(e) => { setFilter(e.target.value); setShown(PAGE_SIZE) }} placeholder={t('Filtra per nome…')} aria-label={t('Filtra file')}
          className="w-full pl-8 pr-3 py-2 rounded-md border bg-background text-sm" />
      </div>

      {list.isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader className="w-4 h-4 animate-spin" /> {t('Lettura…')}</div>
      ) : list.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/50 p-3 text-sm">
          <span className="text-bad-strong">{t('Impossibile leggere l\'elenco file: {msg}', { msg: formatApiError(list.error) })}</span>
          <Button variant="outline" size="sm" className="gap-2 shrink-0" onClick={() => list.refetch()}>
            <RefreshCw className="w-4 h-4" />
            {t('Riprova')}
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <ul className="max-h-60 overflow-y-auto rounded-md border divide-y text-sm" aria-label={t('Elenco file')}>
            {files.length === 0 && <li className="p-3 text-muted-foreground">{t('Nessun file. Salva la configurazione o genera la mesh.')}</li>}
            {visible.map((f) => (
              <li key={f.path}>
                <button type="button" onClick={() => open(f.path, f.size)} aria-current={selected === f.path}
                  className={`w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-accent ${selected === f.path ? 'bg-accent font-medium' : ''}`}>
                  <FileText className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                  <span className="flex-1 truncate font-mono text-xs">{f.path}</span>
                  <span className="text-[10px] text-muted-foreground">{f.size < 1024 ? `${f.size} B` : `${(f.size / 1024).toFixed(1)} kB`}</span>
                </button>
              </li>
            ))}
          </ul>
          {files.length > shown && (
            <Button variant="outline" size="sm" className="w-full" onClick={() => setShown((n) => n + PAGE_SIZE)}>
              {t('Mostra altri {n} file ({m} rimanenti)', { n: Math.min(PAGE_SIZE, files.length - shown), m: files.length - shown })}
            </Button>
          )}
        </div>
      )}

      <ConfirmDialog
        open={pendingOpen !== null}
        title={t('Modifiche non salvate')}
        description={t('Le modifiche a {name} vanno perse se apri un altro file.', { name: selected ?? 'questo file' })}
        confirmLabel={t('Scarta e apri')}
        destructive
        onConfirm={() => {
          if (pendingOpen) show(pendingOpen.path, pendingOpen.size)
          setPendingOpen(null)
        }}
        onCancel={() => setPendingOpen(null)}
      />

      {selected && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs truncate">{selected}{dirty ? ' •' : ''}</span>
            <div className="flex gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                aria-label={t('Scarica file')}
                title={t('Scarica file')}
                onClick={() => downloadBlob(`/files/${projectId}/download/${encodePathSegments(selected)}`, selected.split('/').pop()!)}
              >
                <Download className="w-3.5 h-3.5" />
              </Button>
              <Button size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()} className="gap-1.5">
                {save.isPending ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} {t('Salva')}
              </Button>
            </div>
          </div>
          {file.isLoading ? (
            <div className="text-sm text-muted-foreground">{t('Caricamento…')}</div>
          ) : file.isError ? (
            <div className="text-sm text-bad-strong">{(file.error as Error).message}</div>
          ) : (
            <textarea
              value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} aria-label={t('Contenuto di {name}', { name: selected })}
              className="w-full h-80 rounded-md border bg-viewport text-ok font-mono text-xs p-3 resize-y"
            />
          )}
        </div>
      )}
    </div>
  )
}
