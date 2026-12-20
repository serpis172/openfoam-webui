import React, { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { MeshSettings } from '@/types/mesh'
import { estimateCellCount } from '@/lib/meshEstimate'
import { useI18n } from '@/i18n'

interface Props {
  settings: MeshSettings
  onChange: (settings: Partial<MeshSettings>) => void
}

const AXES = ['x', 'y', 'z'] as const


/** Input numerico per un singolo asse: tiene una bozza locale così si può
 * scrivere "-", "0." o cancellare il valore senza che il campo salti. */
function DomainNumberInput({
  id,
  label,
  value,
  onCommit,
}: {
  id: string
  label: string
  value: number
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(value))

  useEffect(() => {
    setDraft(String(value))
  }, [value])

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-xs text-muted-foreground mb-1">{label}</label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        value={draft}
        onChange={(e) => {
          const raw = e.target.value
          setDraft(raw)
          if (raw.trim() === '') return
          const parsed = Number(raw)
          if (Number.isFinite(parsed)) onCommit(parsed)
        }}
        onBlur={() => setDraft(String(value))}
        className="w-full px-3 py-2 rounded-lg border bg-background font-mono text-sm"
      />
    </div>
  )
}

/** Dominio computazionale, processori e stima celle finali. */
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
      <div className="space-y-4">
        <div>
          <h3 className="font-medium">{t('Dominio Computazionale')}</h3>
          <p className="text-xs text-muted-foreground mt-1">
            {is2d
              ? t('Caso 2D: dominio nel piano X-Y e un solo strato di celle lungo Z. Lo spessore è l\'estensione Z del dominio.')
              : t('Inserisci minimo e massimo del dominio per ogni asse, in metri.')}
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {AXES.map((axis, index) => (
            (is2d && axis === 'z') ? null : (
              <DomainNumberInput
                key={`min-${axis}`}
                id={`mesh-domain-min-${axis}`}
                label={t('Min {axis}', { axis: axis.toUpperCase() })}
                value={settings.domainMin[index]}
                onCommit={(value) => setAxis('domainMin', index, value)}
              />
            )
          ))}
          {AXES.map((axis, index) => (
            (is2d && axis === 'z') ? null : (
              <DomainNumberInput
                key={`max-${axis}`}
                id={`mesh-domain-max-${axis}`}
                label={t('Max {axis}', { axis: axis.toUpperCase() })}
                value={settings.domainMax[index]}
                onCommit={(value) => setAxis('domainMax', index, value)}
              />
            )
          ))}
          {is2d && (
            <DomainNumberInput
              id="mesh-domain-thickness"
              label={t('Spessore Z (m)')}
              value={settings.domainMax[2] - settings.domainMin[2]}
              onCommit={(value) => {
                if (value > 0) {
                  const next = [...settings.domainMax] as [number, number, number]
                  next[2] = settings.domainMin[2] + value
                  onChange({ domainMax: next, cells: [settings.cells[0], settings.cells[1], 1] })
                }
              }}
            />
          )}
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
