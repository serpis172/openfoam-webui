import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Crosshair, Trash2 } from 'lucide-react'
import { useViewportStore } from '@/stores/viewportStore'
import { useWizardStore } from '@/stores/wizardStore'

function fmt(point: [number, number, number]): string {
  return point.map((v) => v.toFixed(4)).join(', ')
}

/** Selezioni con nome fatte nel viewport 3D (click con "seleziona" attivo).
 * Da qui si rinominano, si cancellano e si mandano alle sonde: un punto
 * cliccato senza nome non serviva a niente. */
export function NamedSelectionsCard() {
  const { selections, renameSelection, removeSelection, clearSelections, pickMode, togglePickMode } =
    useViewportStore()
  const { functionObjects, setFunctionObjects } = useWizardStore()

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
      <CardHeader><CardTitle>Selezioni con nome</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button variant={pickMode ? 'default' : 'outline'} size="sm" className="gap-1" onClick={togglePickMode}>
            <Crosshair className="w-3.5 h-3.5" />
            {pickMode ? 'Selezione attiva' : 'Seleziona nel viewport'}
          </Button>
          <Button variant="outline" size="sm" onClick={sendToProbes} disabled={selections.length === 0}>
            Usa come sonde
          </Button>
          <Button variant="ghost" size="sm" onClick={clearSelections} disabled={selections.length === 0}>
            Svuota
          </Button>
        </div>

        {selections.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Nessuna selezione. Attiva «Seleziona nel viewport» e clicca un punto sulla geometria.
          </p>
        ) : (
          <ul className="space-y-2">
            {selections.map((sel) => (
              <li key={sel.id} className="flex items-center gap-2">
                <input
                  aria-label="Nome della selezione"
                  value={sel.name}
                  onChange={(e) => renameSelection(sel.id, e.target.value)}
                  className="flex-1 px-2 py-1.5 rounded-md border bg-background text-sm"
                />
                <span className="font-mono text-[11px] text-muted-foreground">({fmt(sel.point)})</span>
                <Button variant="ghost" size="icon" onClick={() => removeSelection(sel.id)} title="Rimuovi">
                  <Trash2 className="w-4 h-4 text-destructive" />
                </Button>
              </li>
            ))}
          </ul>
        )}

        {selections.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            «Usa come sonde» crea la funzione <span className="font-mono">probes</span> con una sonda per ogni
            selezione: i valori di U e p in quei punti finiscono in <span className="font-mono">postProcessing</span>.
          </p>
        )}
      </CardContent>
    </Card>
  )
}
