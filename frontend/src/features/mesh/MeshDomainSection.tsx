import React from 'react'
import { AlertTriangle } from 'lucide-react'
import type { MeshSettings } from '@/types/mesh'
import { estimateCellCount } from '@/lib/meshEstimate'
import { useI18n } from '@/i18n'

interface Props {
  settings: MeshSettings
  onChange: (settings: Partial<MeshSettings>) => void
}

/** Dominio computazionale, processori e stima celle finali. */
export function MeshDomainSection({ settings, onChange }: Props) {
  const { t } = useI18n()
  const estimate = estimateCellCount(settings)

  return (
    <>
      <div className="space-y-4">
        <h3 className="font-medium">{t('Dominio Computazionale')}</h3>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="mesh-domain-min" className="block text-xs text-muted-foreground mb-1">{t('Min (x y z)')}</label>
            <input
              id="mesh-domain-min"
              type="text"
              value={settings.domainMin.join(' ')}
              onChange={(e) => {
                const values = e.target.value.split(/\s+/).map(Number)
                if (values.length === 3 && values.every(n => !Number.isNaN(n))) onChange({ domainMin: values as [number, number, number] })
              }}
              className="w-full px-3 py-2 rounded-lg border bg-background font-mono text-sm"
            />
          </div>
          <div>
            <label htmlFor="mesh-domain-max" className="block text-xs text-muted-foreground mb-1">{t('Max (x y z)')}</label>
            <input
              id="mesh-domain-max"
              type="text"
              value={settings.domainMax.join(' ')}
              onChange={(e) => {
                const values = e.target.value.split(/\s+/).map(Number)
                if (values.length === 3 && values.every(n => !Number.isNaN(n))) onChange({ domainMax: values as [number, number, number] })
              }}
              className="w-full px-3 py-2 rounded-lg border bg-background font-mono text-sm"
            />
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
