import React, { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { MeshSettings } from '@/types/mesh'
import { estimateCellCount } from '@/lib/meshEstimate'
import { formatDecimal, parseDecimal } from '@/lib/decimal'
import { useI18n } from '@/i18n'

interface Props {
  settings: MeshSettings
  onChange: (settings: Partial<MeshSettings>) => void
}

const AXES = ['x', 'y', 'z'] as const


/** Input numerico per un singolo asse: tiene una bozza locale così si può
 * scrivere "-", "0." o "2,435" senza che il campo salti. Massimo 3 decimali. */
function DomainNumberInput({
  id,
  label,
  value,
  onCommit,
  suffix,
}: {
  id: string
  label: string
  value: number
  onCommit: (value: number) => void
  suffix?: string
}) {
  const [draft, setDraft] = useState(formatDecimal(value))

  useEffect(() => {
    setDraft(formatDecimal(value))
  }, [value])

  return (
    <div className="min-w-0 w-full">
      <label htmlFor={id} className="block text-[11px] text-muted-foreground mb-1">{label}</label>
      <div className="relative">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={draft}
          onChange={(e) => {
            const raw = e.target.value
            setDraft(raw)
            const parsed = parseDecimal(raw)
            if (parsed != null) onCommit(parsed)
          }}
          onBlur={() => setDraft(formatDecimal(value))}
          className="w-full px-2.5 py-1.5 rounded-lg border bg-background font-mono text-sm"
        />
        {suffix && (
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
            {suffix}
          </span>
        )}
      </div>
    </div>
  )
}

/** Dominio computazionale: una riga per asse (X, Y, Z) con Min e Max
 * affiancati, poi spessore 2D, processori e stima celle finali. */
export function MeshDomainSection({ settings, onChange }: Props) {
  const { t } = useI18n()
  const estimate = estimateCellCount(settings)
  const dimension = settings.dimension ?? '3d'
  const is2d = dimension === '2d'

  const setAxis = (kind: 'domainMin' | 'domainMax', axis: number, value: number) => {
    const next = [...settings[kind]] as [number, number, number]
    next[axis] = value
    onChange({ [kind]: next } as Partial<MeshSettings>)
  }

  return (
    <>
      <div className="space-y-3">
        <div>
          <h3 className="font-medium">{t('Dominio Computazionale')}</h3>
          <p className="text-xs text-muted-foreground mt-1">
            {is2d
              ? t('Caso 2D: dominio nel piano X-Y e un solo strato di celle lungo Z. Lo spessore è l\'estensione Z del dominio.')
              : t('Min e Max per ogni asse, in metri (massimo 3 decimali, es. 2,435).')}
          </p>
        </div>

        <div className="rounded-lg border overflow-hidden">
          <div className="grid grid-cols-[2.25rem_1fr_1fr] gap-2 bg-muted/40 px-2 py-1.5 text-[11px] text-muted-foreground">
            <span>{t('Asse')}</span>
            <span>{t('Min (m)')}</span>
            <span>{t('Max (m)')}</span>
          </div>
          <div className="divide-y">
            {AXES.map((axis, index) => {
              if (is2d && axis === 'z') return null
              const upper = axis.toUpperCase()
              return (
                <div
                  key={axis}
                  className="grid grid-cols-[2.25rem_1fr_1fr] gap-2 items-center px-2 py-2"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary font-mono text-sm font-semibold">
                    {upper}
                  </span>
                  <DomainNumberInput
                    id={`mesh-domain-min-${axis}`}
                    label={t('Min {axis}', { axis: upper })}
                    value={settings.domainMin[index]}
                    onCommit={(value) => setAxis('domainMin', index, value)}
                  />
                  <DomainNumberInput
                    id={`mesh-domain-max-${axis}`}
                    label={t('Max {axis}', { axis: upper })}
                    value={settings.domainMax[index]}
                    onCommit={(value) => setAxis('domainMax', index, value)}
                  />
                </div>
              )
            })}
            {is2d && (
              <div className="grid grid-cols-[2.25rem_1fr_1fr] gap-2 items-center px-2 py-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10 text-primary font-mono text-sm font-semibold">
                  Z
                </span>
                <DomainNumberInput
                  id="mesh-domain-thickness"
                  label={t('Spessore Z (m)')}
                  suffix={t('2D')}
                  value={settings.domainMax[2] - settings.domainMin[2]}
                  onCommit={(value) => {
                    if (value > 0) {
                      const next = [...settings.domainMax] as [number, number, number]
                      next[2] = settings.domainMin[2] + value
                      onChange({ domainMax: next, cells: [settings.cells[0], settings.cells[1], 1] })
                    }
                  }}
                />
                <span className="text-xs text-muted-foreground self-end pb-2">{t('1 cella')}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <div>
        <label htmlFor="mesh-processors" className="block text-sm font-medium mb-2">{t('Processori: {value}', { value: settings.processors })}</label>
        <input
          id="mesh-processors"
          type="range" min="1" max="64" step="1"
          value={settings.processors}
          onChange={(e) => onChange({ processors: parseInt(e.target.value) })}
          className="w-full"
        />
      </div>

      <div className="border-t pt-4">
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">{t('Stima celle finali (approssimata)')}</span>
          <span className="font-semibold">{estimate.withRefinement.toLocaleString()}</span>
        </div>
        {estimate.withRefinement > 15_000_000 && (
          <div className="flex items-start gap-2 text-amber-800 text-xs mt-2 bg-amber-50 rounded-lg p-2">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span>{t('Mesh molto grande: il meshing può richiedere parecchia RAM e tempo. Considera di alzare la dimensione cella base o ridurre i livelli di raffinamento.')}</span>
          </div>
        )}
      </div>
    </>
  )
}
