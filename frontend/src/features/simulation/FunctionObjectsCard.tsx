import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { useWizardStore } from '@/stores/wizardStore'
import type { FunctionObjectConfig } from '@/types/functionObjects'
import { useI18n } from '@/i18n'

function toNums(s: string): number[] {
  return s.split(/[,\s]+/).map(x => Number(x.trim())).filter(n => Number.isFinite(n))
}

export function FunctionObjectsCard() {
  const { t } = useI18n()
  const { functionObjects, setFunctionObjects, boundaryConditions } = useWizardStore()
  const wallPatches = boundaryConditions
    .filter(b => b.type === 'wall' || b.type === 'movingWall' || b.type === 'noSlipWall' || b.type === 'slipWall')
    .map(b => b.patchName || b.name)

  const fo = functionObjects

  const commit = (next: FunctionObjectConfig[]) => setFunctionObjects(next)

  const addForces = () => commit([...fo, {
    type: 'forces', name: 'forces',
    patches: wallPatches.length ? wallPatches : ['walls'],
    fields: [], rho: 1.225, origin: [0, 0, 0], probe_locations: [],
  }])

  const addProbes = () => commit([...fo, {
    type: 'probes', name: `probes${fo.length + 1}`,
    patches: [], fields: ['U', 'p'], rho: 1.225, origin: [0, 0, 0],
    probe_locations: [[0, 0, 0]],
  }])

  const remove = (i: number) => commit(fo.filter((_, idx) => idx !== i))

  const update = (i: number, patch: Partial<FunctionObjectConfig>) => {
    const next = fo.map((o, idx) => idx === i ? { ...o, ...patch } : o)
    commit(next)
  }

  return (
    <Card>
      <CardHeader><CardTitle>{t('Oggetti di funzione (forze / sonde)')}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {fo.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {t('Nessun oggetto configurato: verranno generati automaticamente (forze sulle pareti).')}
          </p>
        )}
        {fo.map((o, i) => (
          <div key={i} className="border rounded-md p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{o.type}</span>
              <Button variant="outline" size="sm" onClick={() => remove(i)}>{t('Rimuovi')}</Button>
            </div>
            <label className="text-sm block">
              {t('Nome')}
              <input className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background" value={o.name}
                onChange={(e) => update(i, { name: e.target.value })} />
            </label>
            {(o.type === 'forces' || o.type === 'wallHeatFlux') && (
              <label className="text-sm block">
                {t('Patch (separate da virgola)')}
                <input className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background"
                  value={o.patches.join(', ')}
                  onChange={(e) => update(i, { patches: e.target.value.split(',').map(x => x.trim()).filter(Boolean) })} />
              </label>
            )}
            {o.type === 'forces' && (
              <label className="text-sm block">
                {t('Densità rho (kg/m³)')}
                <input type="number" step="any" className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background" value={o.rho}
                  onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) update(i, { rho: n }) }} />
              </label>
            )}
            {o.type === 'probes' && (
              <>
                <label className="text-sm block">
                  {t('Campi (separati da virgola)')}
                  <input className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background"
                    value={o.fields.join(', ')}
                    onChange={(e) => update(i, { fields: e.target.value.split(',').map(x => x.trim()).filter(Boolean) })} />
                </label>
                <label className="text-sm block">
                  {t('Posizioni sonde (una per riga: x y z)')}
                  <textarea className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background font-mono text-xs" rows={3}
                    value={o.probe_locations.map(p => p.join(' ')).join('\n')}
                    onChange={(e) => {
                      const locs = e.target.value.split('\n').map(line => toNums(line)).filter(arr => arr.length === 3) as [number, number, number][]
                      update(i, { probe_locations: locs })
                    }} />
                </label>
              </>
            )}
          </div>
        ))}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={addForces}>+ {t('Forze')}</Button>
          <Button variant="outline" size="sm" onClick={addProbes}>+ {t('Sonde')}</Button>
        </div>
      </CardContent>
    </Card>
  )
}