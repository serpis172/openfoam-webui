import React, { useState } from 'react'
import { BoundaryConditionsTable } from '@/components/tables/BoundaryConditionsTable'
import { BCSelector } from './BCSelector'
import { BCPresets } from './BCPresets'
import { BCEditDialog, emptyBC } from './BCEditDialog'
import { Button } from '@/components/ui/Button'
import { Plus } from 'lucide-react'
import { useWizardStore } from '@/stores/wizardStore'
import { useViewportStore } from '@/stores/viewportStore'
import { availablePatches } from '@/lib/availablePatches'
import type { BoundaryCondition, BCType } from '@/types/boundaryConditions'
import { useI18n } from '@/i18n'

export function BoundaryConditionsPage() {
  const { t } = useI18n()
  const { boundaryConditions, setBoundaryConditions, meshSettings, geometryFileName } = useWizardStore()
  const patches = availablePatches(meshSettings, geometryFileName)
  const setHoveredPatch = useViewportStore((s) => s.setHoveredPatch)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingBc, setEditingBc] = useState<BoundaryCondition | null>(null)

  const bcForPatch = (patch: string) => boundaryConditions.find((c) => c.patchName === patch)

  const openCreate = (type?: BCType) => {
    setEditingBc(type ? emptyBC(type) : null)
    setDialogOpen(true)
  }

  // Clic su una patch del caso: se ha gia' una BC la modifica, altrimenti ne
  // crea una con patch e nome gia' compilati (il tipo si sceglie nel dialog).
  const openPatch = (patch: string) => {
    const existing = bcForPatch(patch)
    if (existing) {
      setEditingBc(existing)
    } else {
      const bc = emptyBC(patch === 'inlet' ? 'velocityInlet' : patch === 'outlet' ? 'pressureOutlet' : 'wall')
      const lower = patch.toLowerCase()
      bc.patchName = patch
      bc.name = lower.includes('wall') ? t('Pareti') : patch
      if (bc.type === 'velocityInlet') bc.parameters = { velocity: [10, 0, 0] }
      if (bc.type === 'pressureOutlet') bc.parameters = { pressure: 0 }
      setEditingBc(bc)
    }
    setDialogOpen(true)
  }

  const openEdit = (bc: BoundaryCondition) => {
    setEditingBc(bc)
    setDialogOpen(true)
  }

  const saveBc = (bc: BoundaryCondition) => {
    const exists = boundaryConditions.some(c => c.id === bc.id)
    setBoundaryConditions(
      exists
        ? boundaryConditions.map(c => (c.id === bc.id ? bc : c))
        : [...boundaryConditions, bc]
    )
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold mb-2">{t('Boundary Conditions')}</h2>
          <p className="text-muted-foreground">
            {t('Definisci le condizioni al contorno')}
          </p>
        </div>

        <Button className="gap-2" onClick={() => openCreate()}>
          <Plus className="w-4 h-4" />
          {t('Aggiungi BC')}
        </Button>
      </div>

      {boundaryConditions.length === 0 && (
        <div role="alert" className="rounded-md bg-bad/15 text-bad-strong p-3 text-sm">
          {t('Nessuna condizione al contorno: aggiungine almeno una (inlet, outlet, pareti) prima di generare la mesh, altrimenti 0/U resta senza patch e il solver non parte.')}
        </div>
      )}

      {patches.length > 0 && (
        <div className="rounded-lg border p-4 space-y-2">
          <div>
            <h3 className="font-medium">{t('Patch del caso')}</h3>
            <p className="text-xs text-muted-foreground">
              {t('Passa il mouse su una patch per evidenziarla nel viewport; clic per impostarne la condizione.')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {patches.map((patch) => {
              const assigned = bcForPatch(patch)
              return (
                <button
                  key={patch}
                  type="button"
                  onClick={() => openPatch(patch)}
                  onMouseEnter={() => setHoveredPatch(patch)}
                  onMouseLeave={() => setHoveredPatch(null)}
                  onFocus={() => setHoveredPatch(patch)}
                  onBlur={() => setHoveredPatch(null)}
                  className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors hover:border-primary/60 ${
                    assigned ? 'border-ok/50 bg-ok/5' : 'border-border'
                  }`}
                >
                  <span className="block font-mono font-medium">{patch}</span>
                  <span className={assigned ? 'text-ok-strong' : 'text-muted-foreground'}>
                    {assigned ? assigned.type : t('Non impostata')}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6">
        <BoundaryConditionsTable
          conditions={boundaryConditions}
          onChange={setBoundaryConditions}
          onEdit={openEdit}
        />

        <details className="rounded-lg border p-4" open>
          <summary className="cursor-pointer text-sm font-medium">{t('Tipi e preset')}</summary>
          <div className="mt-4 grid grid-cols-1 gap-6">
            <BCSelector onSelect={openCreate} />
            <BCPresets onApply={setBoundaryConditions} meshSettings={meshSettings} geometryFileName={geometryFileName} />
          </div>
        </details>
      </div>

      <BCEditDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        initial={editingBc}
        onSave={saveBc}
        availablePatches={patches}
      />
    </div>
  )
}