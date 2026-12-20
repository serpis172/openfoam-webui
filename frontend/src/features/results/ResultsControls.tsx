import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { resultsApi } from '@/api/results'
import { COLORMAP_NAMES, type ColormapName } from '@/lib/colormaps'
import { useResultsStore } from '@/stores/resultsStore'
import { fieldLabel } from '@/lib/resultFields'
import { useI18n } from '@/i18n'

const AXES = ['x', 'y', 'z'] as const

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm font-medium">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  )
}

function AxisSelect({ value, onChange }: { value: string; onChange: (a: (typeof AXES)[number]) => void }) {
  const { t } = useI18n()
  return (
    <div className="flex gap-1" role="group" aria-label={t('Asse della normale')}>
      {AXES.map((a) => (
        <button key={a} type="button" onClick={() => onChange(a)} aria-pressed={value === a}
          className={`px-3 py-1 rounded text-xs border ${value === a ? 'bg-primary text-primary-foreground' : 'bg-secondary'}`}>
          {a.toUpperCase()}
        </button>
      ))}
    </div>
  )
}

/** Controlli del viewer risultati: campo, colormap, tempo, taglio, clip,
 * linee di flusso, isosuperfici. Cambiano lo stato condiviso (resultsStore)
 * letto da ResultsScene nel viewport centrale. */
export function ResultsControls({ caseId }: { caseId: string }) {
  const { t } = useI18n()
  const v = useResultsStore()
  const timesQ = useQuery({ queryKey: ['res-times', caseId], queryFn: () => resultsApi.times(caseId), retry: false })
  const fieldsQ = useQuery({ queryKey: ['res-fields', caseId, v.timeIndex ?? undefined], queryFn: () => resultsApi.fields(caseId, v.timeIndex ?? undefined), retry: false })

  const times = timesQ.data?.times ?? []
  const fields = fieldsQ.data?.fields ?? []
  const current = fields.find((f) => f.name === v.field)

  if (timesQ.isError || (timesQ.isSuccess && times.length === 0)) {
    return (
      <Card><CardContent className="pt-6 text-sm text-muted-foreground">
        {t('Nessun risultato disponibile. Esegui una simulazione dal passo «Simulazione»: al termine il solver esporta i campi in VTK e compaiono qui.')}
      </CardContent></Card>
    )
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>{t('Campo e tempo')}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {times.length > 1 && (
            <label className="text-sm block">
              {t('Tempo:')} <span className="font-mono">{times[v.timeIndex ?? times.length - 1]?.time}</span>
              <input type="range" min={0} max={times.length - 1} value={v.timeIndex ?? times.length - 1}
                onChange={(e) => { const i = Number(e.target.value); v.set({ timeIndex: i === times.length - 1 ? null : i }) }} className="w-full" />
            </label>
          )}
          <label className="text-sm block">
            {t('Campo')}
            <select value={v.field} onChange={(e) => v.set({ field: e.target.value, iso: { ...v.iso, field: e.target.value, value: null } })}
              className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background">
              {fields.map((f) => <option key={f.name} value={f.name}>{fieldLabel(f.name, t)}{f.type === 'vector' ? ' (modulo)' : ''}</option>)}
            </select>
          </label>
          <label className="text-sm block">
            {t('Colormap')}
            <select value={v.colormap} onChange={(e) => v.set({ colormap: e.target.value as ColormapName })} className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background">
              {COLORMAP_NAMES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <div className="text-sm space-y-1">
            <Toggle label={t('Range manuale')} checked={v.rangeMode === 'manual'}
              onChange={(on) => v.set({ rangeMode: on ? 'manual' : 'auto', min: current?.min ?? v.min, max: current?.max ?? v.max })} />
            {v.rangeMode === 'manual' && (
              <div className="grid grid-cols-2 gap-2">
                <input type="number" step="any" value={v.min} onChange={(e) => v.set({ min: Number(e.target.value) })} className="px-2 py-1 rounded border bg-background" aria-label={t('minimo')} />
                <input type="number" step="any" value={v.max} onChange={(e) => v.set({ max: Number(e.target.value) })} className="px-2 py-1 rounded border bg-background" aria-label={t('massimo')} />
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t('Livelli')}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Toggle label={t('Superficie del dominio (contorni)')} checked={v.surface.enabled} onChange={(enabled) => v.set({ surface: { ...v.surface, enabled } })} />
            {v.surface.enabled && (
              <label className="text-xs block">{t('Opacità {value}%', { value: Math.round(v.surface.opacity * 100) })}
                <input type="range" min={0.1} max={1} step={0.05} value={v.surface.opacity} onChange={(e) => v.set({ surface: { ...v.surface, opacity: Number(e.target.value) } })} className="w-full" />
              </label>
            )}
          </div>

          <div className="space-y-2">
            <Toggle label={t('Piano di taglio')} checked={v.slice.enabled} onChange={(enabled) => v.set({ slice: { ...v.slice, enabled } })} />
            {v.slice.enabled && (<>
              <AxisSelect value={v.slice.normal} onChange={(normal) => v.set({ slice: { ...v.slice, normal } })} />
              <input type="range" min={0} max={1} step={0.01} value={v.slice.position} onChange={(e) => v.set({ slice: { ...v.slice, position: Number(e.target.value) } })} className="w-full" aria-label={t('Posizione del piano')} />
            </>)}
          </div>

          <div className="space-y-2">
            <Toggle label={t('Clip (sezione del volume)')} checked={v.clip.enabled} onChange={(enabled) => v.set({ clip: { ...v.clip, enabled } })} />
            {v.clip.enabled && (<>
              <AxisSelect value={v.clip.normal} onChange={(normal) => v.set({ clip: { ...v.clip, normal } })} />
              <input type="range" min={0} max={1} step={0.01} value={v.clip.position} onChange={(e) => v.set({ clip: { ...v.clip, position: Number(e.target.value) } })} className="w-full" aria-label={t('Posizione del clip')} />
              <Toggle label={t('Inverti lato')} checked={v.clip.invert} onChange={(invert) => v.set({ clip: { ...v.clip, invert } })} />
            </>)}
          </div>

          <div className="space-y-2">
            <Toggle label={t('Linee di flusso (streamlines)')} checked={v.streamlines.enabled} onChange={(enabled) => v.set({ streamlines: { ...v.streamlines, enabled } })} />
            {v.streamlines.enabled && (
              <label className="text-xs block">{t('Semi: {x}×{y}', { x: v.streamlines.seeds, y: v.streamlines.seeds })}
                <input type="range" min={3} max={30} value={v.streamlines.seeds} onChange={(e) => v.set({ streamlines: { ...v.streamlines, seeds: Number(e.target.value) } })} className="w-full" />
              </label>
            )}
          </div>

          <div className="space-y-2">
            <Toggle label={t('Isosuperficie')} checked={v.iso.enabled} onChange={(enabled) => v.set({ iso: { ...v.iso, field: v.field, enabled } })} />
            {v.iso.enabled && current && (
              <label className="text-xs block">{t('Valore di {field}: {value}', { field: v.iso.field, value: (v.iso.value ?? (current.min + current.max) / 2).toPrecision(3) })}
                <input type="range" min={current.min} max={current.max} step={(current.max - current.min) / 200 || 1}
                  value={v.iso.value ?? (current.min + current.max) / 2}
                  onChange={(e) => v.set({ iso: { ...v.iso, field: v.field, value: Number(e.target.value) } })} className="w-full" />
              </label>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
