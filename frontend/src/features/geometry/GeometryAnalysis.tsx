import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Loader, Sparkles, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { geometryApi, type GeometryAnalysis as Analysis } from '@/api/geometry'
import { useWizardStore } from '@/stores/wizardStore'
import { getMaterial } from '@/lib/materials'
import { useToast } from '@/hooks/useToast'
import { useI18n } from '@/i18n'
import type { PhysicsConfig } from '@/types/physics'

const fmt = (n: number, d = 3) => (Math.abs(n) >= 1e4 || (Math.abs(n) < 1e-2 && n !== 0) ? n.toExponential(2) : n.toFixed(d))

/** Analisi CAD + suggerimenti automatici (ROADMAP 3.1): Reynolds, modello di
 * turbolenza, altezza prima cella (y+), dominio e punto di seed sicuri. */
export function GeometryAnalysis({ projectId }: { projectId: string }) {
  const { t } = useI18n()
  const { toast } = useToast()
  const { geometryFileName, physicsConfig, runSettings, setMeshSettings, setPhysicsConfig, setRunSettings } = useWizardStore()
  const [result, setResult] = useState<Analysis | null>(null)
  const [velocity, setVelocity] = useState(runSettings.velocity)

  const material = getMaterial(physicsConfig.materialId)
  const nu = physicsConfig.referenceValues?.viscosity ?? material.kinematicViscosity ?? 1.5e-5

  const analyze = useMutation({
    mutationFn: (repair: boolean) =>
      geometryApi.analyze(projectId, { stl_file: geometryFileName!, velocity, nu, repair }),
    onSuccess: (r, repair) => {
      setResult(r)
      if (repair && r.repair.applied) toast({ title: t('Geometria riparata'), description: r.repair.actions.join(', ') })
    },
    onError: (e: Error) => toast({ title: t('Analisi non riuscita'), description: e.message, variant: 'destructive' }),
  })

  const apply = () => {
    if (!result) return
    const s = result.suggested
    setMeshSettings({
      domainMin: s.domain_min, domainMax: s.domain_max, locationInMesh: s.location_in_mesh,
      cells: s.cells, surfaceRefinement: s.surface_refinement,
      firstLayerThickness: result.flow.suggested_first_layer_thickness,
    })
    setRunSettings({ velocity })
    setPhysicsConfig({ turbulenceModel: result.flow.laminar ? 'laminar' : (result.flow.turbulence_model as PhysicsConfig['turbulenceModel']) })
    toast({ title: t('Suggerimenti applicati'), description: t('Dominio, punto di seed, celle, prima cella e turbolenza aggiornati.') })
  }

  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Sparkles className="w-4 h-4 text-ok-strong" /> {t('Analisi e suggerimenti')}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {!geometryFileName ? (
          <p className="text-sm text-muted-foreground">{t('Carica un file STL per analizzarlo.')}</p>
        ) : (
          <>
            <label className="block text-sm">
              {t('Velocità del flusso lungo +X (m/s)')}
              <input
                type="number" min={0.001} step="any" value={velocity}
                onChange={(e) => setVelocity(Number(e.target.value))}
                className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background"
              />
            </label>
            <div className="flex gap-2">
              <Button onClick={() => analyze.mutate(false)} disabled={analyze.isPending || !(velocity > 0)} className="flex-1 gap-2">
                {analyze.isPending ? <Loader className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} {t('Analizza')}
              </Button>
              <Button variant="outline" onClick={() => analyze.mutate(true)} disabled={analyze.isPending} className="gap-2" title={t('Chiude buchi, riallinea le normali; l\'originale resta in constant/triSurface/.original/')}>
                <Wrench className="w-4 h-4" /> {t('Ripara')}
              </Button>
            </div>
          </>
        )}

        {result && (
          <div className="space-y-3 text-sm">
            {result.warnings.map((w) => (
              <div key={w} className="flex gap-2 rounded-md bg-bad/15 p-2 text-bad-strong"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /><span>{w}</span></div>
            ))}
            {result.warnings.length === 0 && (
              <div className="flex gap-2 text-ok-strong"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> {t('Nessun problema rilevato nella geometria.')}</div>
            )}

            <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">{t('Lunghezza (X)')}</dt><dd className="text-right font-mono">{fmt(result.metrics.characteristic_length)} m</dd>
              <dt className="text-muted-foreground">{t('Area frontale')}</dt><dd className="text-right font-mono">{fmt(result.metrics.frontal_area)} m²</dd>
              <dt className="text-muted-foreground">{t('Superficie chiusa')}</dt><dd className="text-right">{result.metrics.watertight ? t('sì') : t('no')}</dd>
              <dt className="text-muted-foreground">{t('Reynolds')}</dt><dd className="text-right font-mono">{fmt(result.flow.reynolds, 0)}</dd>
              <dt className="text-muted-foreground">{t('Regime')}</dt><dd className="text-right">{result.flow.regime === 'turbulent' ? t('turbolento') : t('laminare')}</dd>
              <dt className="text-muted-foreground">{t('Modello')}</dt><dd className="text-right">{result.flow.laminar ? t('laminare') : result.flow.turbulence_model}</dd>
              <dt className="text-muted-foreground">{t('Prima cella y⁺=1')}</dt><dd className="text-right font-mono">{fmt(result.flow.first_cell_height_yplus1)} m</dd>
              <dt className="text-muted-foreground">{t('Prima cella y⁺=30')}</dt><dd className="text-right font-mono">{fmt(result.flow.first_cell_height_yplus30)} m</dd>
              <dt className="text-muted-foreground">{t('Bloccaggio dominio')}</dt><dd className="text-right font-mono">{(result.suggested.blockage_ratio * 100).toFixed(1)} %</dd>
            </dl>
            <ul className="list-disc pl-4 text-xs text-muted-foreground space-y-0.5">{result.flow.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            {result.repair.applied && <p className="text-xs text-ok-strong">{t('Riparata: {actions}.', { actions: result.repair.actions.join(', ') })}</p>}

            <Button onClick={apply} className="w-full">{t('Applica suggerimenti a mesh e fisica')}</Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}