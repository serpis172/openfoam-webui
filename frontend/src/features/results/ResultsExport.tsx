import React, { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Download, FileText, Camera, Video, Loader } from 'lucide-react'
import { useToast } from '@/hooks/useToast'
import { filesApi } from '@/api/files'
import { downloadBlob } from '@/api/client'

interface ResultsExportProps {
  projectId: string
}

type CsvKind = 'forces' | 'residuals'

export function ResultsExport({ projectId }: ResultsExportProps) {
  const { toast } = useToast()
  const [downloading, setDownloading] = useState(false)
  const [csvBusy, setCsvBusy] = useState<CsvKind | null>(null)

  const handleDownloadAll = async () => {
    setDownloading(true)
    try {
      await filesApi.downloadAll(projectId)
    } catch (err: any) {
      toast({
        title: 'Download fallito',
        description: err?.message || 'Errore sconosciuto',
        variant: 'destructive',
      })
    } finally {
      setDownloading(false)
    }
  }

  // CSV generato dal backend: forze e residui sono file di testo sul server
  // (postProcessing/forces/<t>/forces.dat, residuals.json) che il browser non
  // ha. Il download passa da axios perche' un <a href> non porta con se'
  // l'header X-API-Key.
  const handleCsv = async (kind: CsvKind) => {
    setCsvBusy(kind)
    try {
      await downloadBlob(
        `/jobs/case/${projectId}/export/${kind}.csv`,
        `${projectId}-${kind}.csv`,
      )
    } catch (err: any) {
      toast({
        title: `Esportazione ${kind} fallita`,
        description: err?.message || 'Errore sconosciuto',
        variant: 'destructive',
      })
    } finally {
      setCsvBusy(null)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Esporta</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {/* Screenshot e animazione non hanno un pulsante qui perche' vivono
            dove servono davvero: nella toolbar del viewer 3D, con la scena
            gia' inquadrata. Ripeterli qui sarebbe un secondo comando sulla
            stessa cosa. */}
        <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground space-y-1.5">
          <p className="flex items-center gap-2 text-foreground font-medium">
            <Camera className="w-3.5 h-3.5" />
            Screenshot e animazione
          </p>
          <p>
            Nella toolbar del viewer: <strong>Screenshot</strong> salva un PNG della
            scena, <strong>Animazione</strong> riproduce i tempi salvati della patch
            aperta.
          </p>
          <p className="flex items-center gap-2">
            <Video className="w-3.5 h-3.5" />
            Serve piu' di un tempo scritto: aumenta <code className="font-mono">write_interval</code>{' '}
            o riduci <code className="font-mono">end_time</code>.
          </p>
        </div>

        <Button
          variant="outline"
          className="w-full gap-2"
          onClick={() => void handleCsv('forces')}
          disabled={csvBusy !== null || !projectId}
          title="Serie temporale di forze e momenti (postProcessing/forces)"
        >
          {csvBusy === 'forces' ? (
            <Loader className="w-4 h-4 animate-spin" />
          ) : (
            <FileText className="w-4 h-4" />
          )}
          Forze e momenti (CSV)
        </Button>

        <Button
          variant="outline"
          className="w-full gap-2"
          onClick={() => void handleCsv('residuals')}
          disabled={csvBusy !== null || !projectId}
          title="Residui finali per campo, un campione per riga"
        >
          {csvBusy === 'residuals' ? (
            <Loader className="w-4 h-4 animate-spin" />
          ) : (
            <FileText className="w-4 h-4" />
          )}
          Residui (CSV)
        </Button>

        <Button className="w-full gap-2 mt-2" onClick={handleDownloadAll} disabled={downloading || !projectId}>
          {downloading ? <Loader className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          Scarica Tutto (ZIP)
        </Button>
      </CardContent>
    </Card>
  )
}
