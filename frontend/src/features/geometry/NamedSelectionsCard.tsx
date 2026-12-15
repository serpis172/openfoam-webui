import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Crosshair, Trash2, Box } from 'lucide-react'
import { useViewportStore } from '@/stores/viewportStore'
import { useWizardStore } from '@/stores/wizardStore'
import { useI18n } from '@/i18n'

function fmt(point: [number, number, number]): string {
  return point.map((v) => v.toFixed(4)).join(', ')
}

/** Selezioni con nome fatte nel viewport 3D (click con "seleziona" attivo).
 * Da qui si rinominano, si cancellano e si mandano alle sonde: un punto
 * cliccato senza nome non serviva a niente. */
export function NamedSelectionsCard() {
  const { t } = useI18n()
  const { selections, renameSelection, removeSelection, clearSelections, pickMode, togglePickMode } =
    useViewportStore()
  const { functionObjects, setFunctionObjects, meshSettings, setMeshSettings } = useWizardStore()

  /** Regione di raffinamento dal riquadro delle selezioni 3D (Fase 4.5).
   * Un solo punto -> cubo attorno al punto; piu' punti -> box che li
   * contiene, con un margine del 10% (minimo 0.05 m). */
  const addRefinementFromSelection = () => {
    if (selections.length === 0) return
    const points = selections.map((s) => s.point)
    const min: [number, number, number] = [0, 0, 0]
    const max: [number, number, number] = [0, 0, 0]
    for (let axis = 0; axis < 3; axis++) {
      const values = points.map((p) => p[axis])
      min[axis] = Math.min(...values)
      max[axis] = Math.max(...values)
      const span = max[axis] - min[axis]
      const pad = Math.max(0.05, span * 0.1)
      min[axis] -= pad
      max[axis] += pad
    }
    const existing = new Set(meshSettings.refinementBoxes.map((b) => b.name))
    let base = selections.length === 1
      ? selections[0].name.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 30) || 'region'
      : `region_${meshSettings.refinementBoxes.length + 1}`
    if (/^[0-9]/.test(base)) base = `r_${base}`
    let name = base
    let suffix = 2
    while (existing.has(name)) name = `${base}_${suffix++}`
    setMeshSettings({
      refinementBoxes: [
        ...meshSettings.refinementBoxes,
        { name, min, max, level: meshSettings.surfaceRefinement || 2 },
      ],
    })
  }

  const sendToProbes = () => {
    if (selections.length === 0) return
    const name = 'probes_selections'
    const others = functionObjects.filter((fo) => fo.name !== name)
    setFunctionObjects([
      ...others,
      {
        type: 'probes',
        name,
        patches: [],
        fields: ['U', 'p'],
        rho: 1.225,
        origin: [0, 0, 0],
        probe_locations: selections.map((s) => s.point),
      },
    ])
  }

  return (
    <Card>
      <CardHeader><CardTitle>{t('Selezioni con nome')}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button variant={pickMode ? 'default' : 'outline'} size="sm" className="gap-1" onClick={togglePickMode}>
            <Crosshair className="w-3.5 h-3.5" />
            {pickMode ? t('Selezione attiva') : t('Seleziona nel viewport')}
          </Button>
          <Button variant="outline" size="sm" className="gap-1" onClick={addRefinementFromSelection} disabled={selections.length === 0}>
            <Box className="w-3.5 h-3.5" />
            {t('Regione di raffinamento')}
          </Button>
          <Button variant="outline" size="sm" onClick={sendToProbes} disabled={selections.length === 0}>
            {t('Usa come sonde')}
          </Button>
          <Button variant="ghost" size="sm" onClick={clearSelections} disabled={selections.length === 0}>
            {t('Svuota')}
          </Button>
        </div>

        {selections.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t('Nessuna selezione. Attiva «Seleziona nel viewport» e clicca un punto sulla geometria.')}
          </p>
        ) : (
          <ul className="space-y-2">
            {selections.map((sel) => (
              <li key={sel.id} className="flex items-center gap-2">
                <input
                  aria-label={t('Nome della selezione')}
                  value={sel.name}
                  onChange={(e) => renameSelection(sel.id, e.target.value)}
                  className="flex-1 px-2 py-1.5 rounded-md border bg-background text-sm"
                />
                <span className="font-mono text-[11px] text-muted-foreground">({fmt(sel.point)})</span>
                <Button variant="ghost" size="icon" onClick={() => removeSelection(sel.id)} title={t('Rimuovi')}>
                  <Trash2 className="w-4 h-4 text-destructive" />
                </Button>
              </li>
            ))}
          </ul>
        )}

        {selections.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            {t('«Usa come sonde» crea la funzione probes con una sonda per ogni selezione: i valori di U e p in quei punti finiscono in postProcessing. «Regione di raffinamento» crea un box attorno alle selezioni (usato da snappyHexMesh e cfMesh).')}
          </p>
        )}
      </CardContent>
    </Card>
  )
}