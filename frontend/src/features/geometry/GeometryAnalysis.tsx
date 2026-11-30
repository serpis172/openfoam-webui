import React, { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Loader2, Ruler, Wrench } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { geometryApi } from '@/api/geometry'
import { useWizardStore } from '@/stores/wizardStore'
import { useToast } from '@/hooks/useToast'

// Stessi default del pannello Fisica: qui servono solo per non perdere i
// valori di riferimento gia' inseriti quando si aggiorna la lunghezza.
const DEFAULT_REFERENCE = {
  velocity: 10,
  length: 1,
  density: 1.225,
  viscosity: 1.5e-5,
}

function formatNumber(value: number, digits = 4): string {
  if (!Number.isFinite(value)) return '—'
  if (value !== 0 && Math.abs(value) < 1e-3) return value.toExponential(2)
  return value.toLocaleString('it-IT', { maximumFractionDigits: digits })
}

/**
 * Analisi geometrica dello STL (ROADMAP 3.1) + riparazione.
 *
 * La lunghezza caratteristica era l'unico numero che il CAD "conosceva" e
 * l'utente doveva copiare a mano in Fisica per avere un Reynolds sensato:
 * da qui si applica con un click.
 */
export function GeometryAnalysis({ projectId }: { projectId: string }) {
  const stlFileName = useWizardStore(s => s.stlFileName)
  const setStlFileName = useWizardStore(s => s.setStlFileName)
  const { physicsConfig, setPhysicsConfig } = useWizardStore()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [repairedFile, setRepairedFile] = useState<string | null>(null)

  const analysisQuery = useQuery({
    queryKey: ['geometry-analysis', projectId, stlFileName],
    queryFn: () => geometryApi.analyse(projectId, stlFileName ?? ''),
    enabled: !!projectId && !!stlFileName,
    retry: false,
  })

  const repairMutation = useMutation({
    mutationFn: () => geometryApi.repair(projectId, stlFileName ?? ''),
    onSuccess: (data) => {
      setRepairedFile(data.repaired_file)
      queryClient.invalidateQueries({ queryKey: ['files', projectId] })
      queryClient.invalidateQueries({ queryKey: ['geometry-analysis', projectId] })
      toast({
        title: 'Geometria riparata',
        description:
          `${data.repaired_file}: ${data.summary.duplicate_removed} duplicati e ` +
          `${data.summary.degenerate_removed} degeneri rimossi, ` +
          `${data.summary.flipped_triangles} triangoli riorientati. ` +
          (data.after.closed === false
            ? `Restano ${data.after.boundary_edges} bordi aperti: i buchi vanno chiusi nel CAD.`
            : 'La superficie risulta chiusa.'),
      })
    },
    onError: (error: Error) => {
      toast({ title: 'Riparazione fallita', description: error.message, variant: 'destructive' })
    },
  })

  const applyReferenceLength = () => {
    const length = analysisQuery.data?.characteristic_length
    if (!length) return

    setPhysicsConfig({
      referenceValues: {
        ...DEFAULT_REFERENCE,
        ...(physicsConfig.referenceValues ?? {}),
        length,
      },
    })
    toast({
      title: 'Lunghezza di riferimento aggiornata',
      description: `L = ${length} m impostata in Fisica: Reynolds e stima y+ usano questo valore.`,
    })
  }

  const analysis = analysisQuery.data

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Analisi Geometrica</CardTitle>
        {analysis && (
          <Badge variant={analysis.closed === false ? 'destructive' : analysis.closed ? 'success' : 'secondary'}>
            {analysis.closed === null ? 'Topologia non controllata' : analysis.closed ? 'Superficie chiusa' : 'Superficie aperta'}
          </Badge>
        )}
      </CardHeader>
      <CardContent>
        {!stlFileName ? (
          <EmptyState
            title="Nessuna geometria selezionata"
            description="Carica uno STL e selezionalo per calcolare area frontale, volume e chiusura."
          />
        ) : analysisQuery.isLoading ? (
          <p className="text-sm text-muted-foreground flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Analisi del file sul server…
          </p>
        ) : analysisQuery.isError ? (
          <p className="text-sm text-destructive">
            {(analysisQuery.error as Error).message}
          </p>
        ) : analysis ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <Metric label="Triangoli" value={analysis.triangles.toLocaleString('it-IT')} />
              <Metric label="Vertici" value={analysis.vertices.toLocaleString('it-IT')} />
              <Metric label="Volume" value={`${formatNumber(analysis.volume)} m³`} />
              <Metric label="Area superficie" value={`${formatNumber(analysis.surface_area)} m²`} />
              <Metric label="Area frontale" value={`${formatNumber(analysis.frontal_area)} m²`} />
              <Metric label="L caratteristica" value={`${formatNumber(analysis.characteristic_length)} m`} />
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
              <span>
                Bbox x: {formatNumber(analysis.size[0])} m · y: {formatNumber(analysis.size[1])} m · z:{' '}
                {formatNumber(analysis.size[2])} m
              </span>
              <span>
                Spigoli aperti: {analysis.boundary_edges ?? '—'} · non-manifold:{' '}
                {analysis.non_manifold_edges ?? '—'}
              </span>
              <span>Normali verso l&apos;esterno: {analysis.orientation_outward ? 'sì' : 'no'}</span>
              <span>Triangoli degeneri: {analysis.degenerate_triangles}</span>
            </div>

            {analysis.advice.length > 0 && (
              <div className="space-y-1.5 rounded-lg bg-warning/10 p-3">
                {analysis.advice.map((line, index) => (
                  <p key={index} className="text-xs text-warning flex gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    {line}
                  </p>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={applyReferenceLength}
                title="Scrive questa lunghezza nei valori di riferimento del pannello Fisica"
              >
                <Ruler className="w-3.5 h-3.5" />
                Usa L in Fisica
              </Button>

              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => repairMutation.mutate()}
                disabled={repairMutation.isPending}
              >
                {repairMutation.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wrench className="w-3.5 h-3.5" />
                )}
                Ripara geometria
              </Button>

              {repairedFile && (
                <Button
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setStlFileName(repairedFile)}
                  title="Usa il file riparato per il meshing"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Usa {repairedFile}
                </Button>
              )}
            </div>

            <p className="text-[10px] text-muted-foreground">
              L&apos;area frontale è la sagoma proiettata sul piano y-z (direzione del flusso). Per una superficie
              aperta è una stima per eccesso. La riparazione salda i vertici, scarta duplicati e degeneri e
              riorienta le normali; i buchi non vengono tappati, perché una faccia chiusa automaticamente non è
              quella che ha disegnato il CAD.
            </p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="p-3 rounded-lg bg-muted">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-semibold font-mono">{value}</p>
    </div>
  )
}
