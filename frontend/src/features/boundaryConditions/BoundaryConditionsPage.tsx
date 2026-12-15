import React, { useState } from 'react'
import { BoundaryConditionsTable } from '@/components/tables/BoundaryConditionsTable'
import { BCSelector } from './BCSelector'
import { BCPresets } from './BCPresets'
import { BCEditDialog, emptyBC } from './BCEditDialog'
import { Button } from '@/components/ui/Button'
import { Plus } from 'lucide-react'
import { useWizardStore } from '@/stores/wizardStore'
import { availablePatches } from '@/lib/availablePatches'
import type { BoundaryCondition, BCType } from '@/types/boundaryConditions'
import { useI18n } from '@/i18n'

export function BoundaryConditionsPage() {
  const { t } = useI18n()
  const { boundaryConditions, setBoundaryConditions, meshSettings, geometryFileName } = useWizardStore()
  const patches = availablePatches(meshSettings, geometryFileName)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingBc, setEditingBc] = useState<BoundaryCondition | null>(null)

  const openCreate = (type?: BCType) => {
    setEditingBc(type ? emptyBC(type) : null)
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
        <div role="alert" className="rounded-md bg-bad/15 text-bad p-3 text-sm">
          {t('Nessuna condizione al contorno: aggiungine almeno una (inlet, outlet, pareti) prima di generare la mesh, altrimenti 0/U resta senza patch e il solver non parte.')}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <BoundaryConditionsTable
            conditions={boundaryConditions}
            onChange={setBoundaryConditions}
            onEdit={openEdit}
          />
        </div>

        <div className="space-y-6">
          <BCSelector onSelect={openCreate} />
          <BCPresets onApply={setBoundaryConditions} meshSettings={meshSettings} geometryFileName={geometryFileName} />
        </div>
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