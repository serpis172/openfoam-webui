import React, { useState } from 'react'
import { Card, CardContent } from '@/components/ui/Card'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Square, Trash2, Loader } from 'lucide-react'
import type { Run } from '@/types/run'
import { formatDate, formatDuration } from '@/lib/utils'
import { runsApi } from '@/api/runs'
import { useToast } from '@/hooks/useToast'
import { useI18n } from '@/i18n'

interface RunsTableProps {
  runs: Run[]
  onCancelled?: () => void
  onDeleted?: () => void
}

const CANCELLABLE_STATUSES = new Set(['queued', 'preparing', 'meshing', 'running', 'postprocessing'])

export function RunsTable({ runs, onCancelled, onDeleted }: RunsTableProps) {
  const { t } = useI18n()
  const { toast } = useToast()
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Run | null>(null)

  const handleCancel = async (runId: string) => {
    setCancellingId(runId)
    try {
      await runsApi.cancel(runId)
      toast({ title: t('Annullamento richiesto'), description: t('La simulazione si fermerà a breve.') })
      onCancelled?.()
    } catch (err: unknown) {
      toast({ title: t('Impossibile annullare'), description: (err instanceof Error ? err.message : '') || t('Errore sconosciuto'), variant: 'destructive' })
    } finally {
      setCancellingId(null)
    }
  }

  const handleDelete = async (run: Run) => {
    setPendingDelete(null)
    setDeletingId(run.id)
    try {
      await runsApi.remove(run.projectId, run.id)
      toast({ title: t('Run eliminata'), description: t('La voce è stata rimossa dallo storico.') })
      onDeleted?.()
    } catch (err: unknown) {
      toast({ title: t('Impossibile eliminare'), description: (err instanceof Error ? err.message : '') || t('Errore sconosciuto'), variant: 'destructive' })
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <Card>
      <CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b">
              <th className="text-left p-2.5 text-xs font-medium text-muted-foreground">{t('ID')}</th>
              <th className="text-left p-2.5 text-xs font-medium text-muted-foreground">{t('Stato')}</th>
              <th className="text-left p-2.5 text-xs font-medium text-muted-foreground">{t('Step')}</th>
              <th className="text-left p-2.5 text-xs font-medium text-muted-foreground">{t('Cores')}</th>
              <th className="text-left p-2.5 text-xs font-medium text-muted-foreground">{t('Iniziato')}</th>
              <th className="text-left p-2.5 text-xs font-medium text-muted-foreground">{t('Durata')}</th>
              <th className="text-left p-2.5 text-xs font-medium text-muted-foreground">{t('Azioni')}</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => {
              const cancellable = CANCELLABLE_STATUSES.has(run.status)
              return (
                <tr key={run.id} className="border-b hover:bg-muted/50">
                  <td className="p-2.5 font-mono text-sm">{run.id.slice(0, 8)}</td>
                  <td className="p-2.5">
                    <StatusBadge status={run.status} />
                  </td>
                  <td className="p-2.5 text-sm">{run.currentStep || '-'}</td>
                  <td className="p-2.5 text-sm">{run.cores}</td>
                  <td className="p-2.5 text-sm">
                    {run.startedAt ? formatDate(run.startedAt) : '-'}
                  </td>
                  <td className="p-2.5 text-sm">
                    {run.duration ? formatDuration(run.duration) : '-'}
                  </td>
                  <td className="p-2.5">
                    <div className="flex gap-2">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleCancel(run.id)}
                        disabled={!cancellable || cancellingId === run.id}
                        title={cancellable ? t('Annulla simulazione') : t('Non annullabile: già conclusa')}
                        aria-label={cancellable ? t('Annulla simulazione') : t('Non annullabile: già conclusa')}
                      >
                        {cancellingId === run.id ? <Loader className="w-4 h-4 animate-spin" /> : <Square className="w-4 h-4" />}
                      </Button>
                      {/* "Refresh" per-riga sarebbe ridondante: la pagina
                       * polla già da sola. L'eliminazione tocca solo lo
                       * storico in case.json, non i file del caso. */}
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setPendingDelete(run)}
                        disabled={cancellable || deletingId === run.id}
                        title={cancellable ? t('Run in corso: annullala prima') : t('Elimina dallo storico')}
                        aria-label={cancellable ? t('Run in corso: annullala prima') : t('Elimina dallo storico')}
                      >
                        {deletingId === run.id
                          ? <Loader className="w-4 h-4 animate-spin" />
                          : <Trash2 className="w-4 h-4 text-destructive" />}
                      </Button>
                    </div>
                  </td>
                </tr>
              )
            })}
            {runs.length === 0 && (
              <tr>
                <td colSpan={7} className="p-8 text-center text-muted-foreground">
                  {t('Nessuna simulazione. Avvia una nuova simulazione.')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </CardContent>
      <ConfirmDialog
        open={pendingDelete !== null}
        title={t('Eliminare questa run dallo storico?')}
        description={t('I file del caso restano. La voce sparisce dallo storico e non si recupera.')}
        confirmLabel={t('Elimina run')}
        destructive
        onConfirm={() => { if (pendingDelete) void handleDelete(pendingDelete) }}
        onCancel={() => setPendingDelete(null)}
      />
    </Card>
  )
}