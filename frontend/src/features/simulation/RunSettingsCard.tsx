import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { useWizardStore, type RunSettings } from '@/stores/wizardStore'

function Num({ label, value, onChange, step = 'any', min }: { label: string; value: number; onChange: (n: number) => void; step?: string; min?: number }) {
  return (
    <label className="text-sm block">
      {label}
      <input
        type="number" value={value} step={step} min={min}
        onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) onChange(n) }}
        className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background"
      />
    </label>
  )
}

/** Parametri che prima erano costanti nascoste in configMapping.ts. */
export function RunSettingsCard() {
  const { runSettings: r, setRunSettings, physicsConfig } = useWizardStore()
  const set = (p: Partial<RunSettings>) => setRunSettings(p)
  const transient = physicsConfig.analysisType === 'transient'

  return (
    <Card>
      <CardHeader><CardTitle>Parametri di esecuzione</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Num label="Velocità ingresso (m/s)" value={r.velocity} min={0} onChange={(n) => set({ velocity: n })} />
          <Num label={transient ? 'Tempo finale (s)' : 'Iterazioni'} value={r.endTime} min={1} onChange={(n) => set({ endTime: n })} />
          <Num label={transient ? 'Intervallo scrittura (s)' : 'Scrivi ogni (iter.)'} value={r.writeInterval} min={0} onChange={(n) => set({ writeInterval: n })} />
          <Num label="Passo Δt" value={r.deltaT} min={0} onChange={(n) => set({ deltaT: n })} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={r.cleanStart} onChange={(e) => set({ cleanStart: e.target.checked })} />
          Riparti da zero (cancella mesh e tempi precedenti)
        </label>
        <label className="text-sm block">
          Acceleratore solver lineari (OGL / Ginkgo)
          <select
            value={r.gpuExecutor}
            onChange={(e) => set({ gpuExecutor: e.target.value as RunSettings['gpuExecutor'] })}
            className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background"
          >
            <option value="none">Nessuno (solver OpenFOAM standard)</option>
            <option value="omp">OpenMP</option>
            <option value="cuda">GPU NVIDIA (CUDA)</option>
            <option value="hip">GPU AMD (HIP)</option>
          </select>
          {r.gpuExecutor !== 'none' && (
            <span className="block text-xs text-muted-foreground mt-1">
              Sperimentale: richiede l'immagine worker con OGL (docker-compose.gpu.yml). Senza, il solver non parte.
            </span>
          )}
        </label>
      </CardContent>
    </Card>
  )
}
