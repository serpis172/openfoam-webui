import React, { useEffect, useState } from 'react'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import type { BoundaryCondition, BCType } from '@/types/boundaryConditions'
import { useWizardStore } from '@/stores/wizardStore'
import { useI18n } from '@/i18n'

// I solver comprimibili leggono p in pascal assoluti, quelli incomprimibili
// in pressione cinematica (p/rho). La UI mostra la convenzione del caso
// corrente invece di lasciare che 1e5 diventi 201325 Pa senza dirlo.
const ATMOSPHERIC_PRESSURE = 101325

const BC_TYPE_OPTIONS: { id: BCType; name: string; needsVelocity?: boolean; needsPressure?: boolean }[] = [
  { id: 'velocityInlet', name: 'Velocity Inlet', needsVelocity: true },
  { id: 'pressureInlet', name: 'Pressure Inlet', needsPressure: true },
  { id: 'pressureOutlet', name: 'Pressure Outlet', needsPressure: true },
  { id: 'flowRateInlet', name: 'Flow Rate Inlet', needsVelocity: true },
  { id: 'wall', name: 'Wall (no-slip)' },
  { id: 'movingWall', name: 'Moving Wall', needsVelocity: true },
  { id: 'noSlipWall', name: 'No-Slip Wall' },
  { id: 'slipWall', name: 'Slip Wall' },
  { id: 'symmetry', name: 'Symmetry' },
  { id: 'cyclic', name: 'Cyclic' },
  { id: 'empty', name: 'Empty (2D)' },
  { id: 'wedge', name: 'Wedge (assialsimmetrico)' },
]

interface BCEditDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: BoundaryCondition | null
  onSave: (bc: BoundaryCondition) => void
  availablePatches?: string[]
}

function emptyBC(type: BCType = 'velocityInlet'): BoundaryCondition {
  return {
    id: `bc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: '',
    patchName: '',
    type,
    parameters: {},
    faceIds: [],
    color: '#60a5fa',
    valid: true,
    errors: [],
  }
}

export function BCEditDialog({ open, onOpenChange, initial, onSave, availablePatches }: BCEditDialogProps) {
  const { t } = useI18n()
  const [bc, setBc] = useState<BoundaryCondition>(initial ?? emptyBC())
  const compressible = useWizardStore(
    state => state.physicsConfig.compressibility === 'compressible'
  )

  useEffect(() => {
    if (open) setBc(initial ?? emptyBC())
  }, [open, initial])

  const typeInfo = BC_TYPE_OPTIONS.find(t => t.id === bc.type)
  const velocity = (bc.parameters.velocity as number[] | undefined) ?? [0, 0, 0]
  const pressure = (bc.parameters.pressure as number | undefined) ?? 0
  const temperatureType = (bc.parameters.temperatureType as string | undefined) ?? 'zeroGradient'
  const temperature = (bc.parameters.temperature as number | undefined) ?? 300

  const canSave = bc.name.trim().length > 0 && bc.patchName.trim().length > 0

  const handleSave = () => {
    if (!canSave) return
    onSave({ ...bc, valid: true, errors: [] })
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[480px] p-6 space-y-4">
        <h3 className="text-lg font-semibold">
          {initial ? t('Modifica Boundary Condition') : t('Nuova Boundary Condition')}
        </h3>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="bc-name" className="block text-xs font-medium mb-1">{t('Nome')}</label>
            <input
              id="bc-name"
              className="w-full px-3 py-2 rounded-lg border bg-background text-sm"
              value={bc.name}
              onChange={e => setBc({ ...bc, name: e.target.value })}
              placeholder={t('es. Inlet principale')}
            />
          </div>
          <div>
            <label htmlFor="bc-patch" className="block text-xs font-medium mb-1">{t('Patch (nome OpenFOAM)')}</label>
            {availablePatches && availablePatches.length > 0 ? (
              <select
                id="bc-patch"
                className="w-full px-3 py-2 rounded-lg border bg-background text-sm font-mono"
                value={bc.patchName}
                onChange={e => setBc({ ...bc, patchName: e.target.value })}
              >
                <option value="">{t('— scegli patch —')}</option>
                {availablePatches.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            ) : (
              <input
                id="bc-patch"
                className="w-full px-3 py-2 rounded-lg border bg-background text-sm font-mono"
                value={bc.patchName}
                onChange={e => setBc({ ...bc, patchName: e.target.value })}
                placeholder={t('es. inlet')}
              />
            )}
          </div>
        </div>

        <div>
          <label htmlFor="bc-type" className="block text-xs font-medium mb-1">{t('Tipo')}</label>
          <select
            id="bc-type"
            className="w-full px-3 py-2 rounded-lg border bg-background text-sm"
            value={bc.type}
            onChange={e => setBc({ ...bc, type: e.target.value as BCType })}
          >
            {BC_TYPE_OPTIONS.map(option => (
              <option key={option.id} value={option.id}>{t(option.name)}</option>
            ))}
          </select>
          {bc.type === 'empty' && !['front', 'back'].includes(bc.patchName) && (
            <p className="text-[10px] text-bad-strong mt-1">
              {t('Empty serve solo sulle facce di un caso 2D (patch front/back). Su un altro patch OpenFOAM si ferma all\'avvio.')}
            </p>
          )}
          {bc.type === 'wedge' && (
            <p className="text-[10px] text-muted-foreground mt-1">
              {t('Wedge vuole una mesh assialsimmetrica a cuneo: questa UI non la genera ancora, quindi il tipo resta disponibile solo per casi preparati a mano.')}
            </p>
          )}
        </div>

        {typeInfo?.needsVelocity && (
          <div>
            <label className="block text-xs font-medium mb-1">{t('Velocità (x y z) [m/s]')}</label>
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2].map(i => (
                <input
                  key={i}
                  type="number"
                  aria-label={`${t('Velocità (x y z) [m/s]')} ${i + 1}`}
                  className="px-3 py-2 rounded-lg border bg-background text-sm"
                  value={velocity[i]}
                  onChange={e => {
                    const next = [...velocity]
                    next[i] = Number(e.target.value)
                    setBc({ ...bc, parameters: { ...bc.parameters, velocity: next } })
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {typeInfo?.needsPressure && (
          <div>
            <label htmlFor="bc-pressure" className="block text-xs font-medium mb-1">
              {compressible
                ? t('Pressione relativa [Pa] (0 = 1 atm)')
                : t('Pressione cinematica [m²/s²] (p/ρ)')}
            </label>
            <input
              id="bc-pressure"
              type="number"
              className="w-full px-3 py-2 rounded-lg border bg-background text-sm"
              value={pressure}
              onChange={e => setBc({ ...bc, parameters: { ...bc.parameters, pressure: Number(e.target.value) } })}
            />
            <p className="text-[10px] text-muted-foreground mt-1">
              {compressible
                ? t('Caso comprimibile: nel dict finisce la pressione assoluta, {p} + {atm} = {total} Pa.', { p: pressure, atm: ATMOSPHERIC_PRESSURE, total: round(pressure + ATMOSPHERIC_PRESSURE, 0) })
                : t('Caso incomprimibile: il valore è la pressione cinematica p/ρ, non pascal. Un outlet a 0 è la scelta abituale.')}
            </p>
          </div>
        )}

        {/* Temperatura: rilevante per qualunque tipo di patch quando il
         * caso ha scambio termico attivo. zeroGradient (default) = nessuno
         * scambio (parete adiabatica / temperatura non imposta). */}
        <div className="border-t pt-3">
          <label className="block text-xs font-medium mb-1">{t('Temperatura (solo se il caso ha scambio termico attivo)')}</label>
          <div className="flex gap-2">
            <select
              aria-label={t('Temperatura (solo se il caso ha scambio termico attivo)')}
              className="px-3 py-2 rounded-lg border bg-background text-sm"
              value={temperatureType}
              onChange={e => setBc({ ...bc, parameters: { ...bc.parameters, temperatureType: e.target.value } })}
            >
              <option value="zeroGradient">{t('Adiabatica (nessuno scambio)')}</option>
              <option value="fixedValue">{t('Temperatura imposta')}</option>
              <option value="inletOutlet">{t('Temperatura di ingresso flusso')}</option>
            </select>
            {temperatureType !== 'zeroGradient' && (
              <input
                type="number"
                aria-label={t('Kelvin')}
                className="flex-1 px-3 py-2 rounded-lg border bg-background text-sm"
                value={temperature}
                onChange={e => setBc({ ...bc, parameters: { ...bc.parameters, temperature: Number(e.target.value) } })}
                placeholder={t('Kelvin')}
              />
            )}
          </div>
          {temperatureType !== 'zeroGradient' && (
            <p className="text-[10px] text-muted-foreground mt-1">
              {t('{value} K ≈ {celsius} °C', { value: temperature, celsius: round(temperature - 273.15) })}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('Annulla')}</Button>
          <Button onClick={handleSave} disabled={!canSave}>{t('Salva')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function round(n: number, decimals = 1): number {
  const f = Math.pow(10, decimals)
  return Math.round(n * f) / f
}

export { emptyBC }