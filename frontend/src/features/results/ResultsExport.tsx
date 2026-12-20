import { useState } from 'react'
import { Camera, Download, FileSpreadsheet, FileText, Loader } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { filesApi } from '@/api/files'
import { runsApi } from '@/api/runs'
import { useToast } from '@/hooks/useToast'
import { useViewportStore } from '@/stores/viewportStore'
import { useI18n } from '@/i18n'

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name; a.click()
  URL.revokeObjectURL(url)
}

export function ResultsExport({ projectId }: { projectId: string }) {
  const { t } = useI18n()
  const { toast } = useToast()
  const capture = useViewportStore((s) => s.capture)
  const [busy, setBusy] = useState<string | null>(null)

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    try { await fn() } catch (e: unknown) { toast({ title: t('Esportazione fallita'), description: e instanceof Error ? e.message : String(e), variant: 'destructive' }) } finally { setBusy(null) }
  }

  const exportCsv = () => run('csv', async () => {
    const { residuals } = await runsApi.residuals(projectId)
    const fields = Object.keys(residuals)
    if (fields.length === 0) throw new Error(t('Nessun residuo da esportare'))
    const rows = Math.max(...fields.map((f) => residuals[f].length))
    const lines = [['iterazione', ...fields].join(',')]
    for (let i = 0; i < rows; i++) lines.push([i + 1, ...fields.map((f) => residuals[f][i] ?? '')].join(','))
    download(`${projectId}-residui.csv`, new Blob([lines.join('\n')], { type: 'text/csv' }))
  })

  const screenshot = () => {
    const url = capture?.()
    if (!url) { toast({ title: t('Screenshot non disponibile'), variant: 'destructive' }); return }
    const a = document.createElement('a'); a.href = url; a.download = `${projectId}-risultati.png`; a.click()
  }

  return (
    <Card>
      <CardHeader><CardTitle>{t('Esporta')}</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        <Button variant="outline" className="w-full gap-2" onClick={screenshot}><Camera className="w-4 h-4" /> {t('Screenshot PNG')}</Button>
        <Button variant="outline" className="w-full gap-2" onClick={() => run('report', () => runsApi.downloadReport(projectId))} disabled={busy === 'report'}>
          {busy === 'report' ? <Loader className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />} {t('Report PDF (mesh, BC, Cd/Cl)')}
        </Button>
        <Button variant="outline" className="w-full gap-2" onClick={exportCsv} disabled={busy === 'csv'}>
          {busy === 'csv' ? <Loader className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />} {t('Residui (CSV)')}
        </Button>
        <Button className="w-full gap-2" onClick={() => run('zip', () => filesApi.downloadAll(projectId))} disabled={busy === 'zip'}>
          {busy === 'zip' ? <Loader className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} {t('Scarica tutto (ZIP)')}
        </Button>
      </CardContent>
    </Card>
  )
}
