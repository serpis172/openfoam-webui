import React from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Wind, Droplet, Thermometer } from 'lucide-react'
import type { MeshSettings } from '@/types/mesh'
import type { BoundaryCondition } from '@/types/boundaryConditions'
import { emptyBC } from './BCEditDialog'
import { availablePatches } from '@/lib/availablePatches'
import { useI18n } from '@/i18n'

function makeBc(overrides: Partial<BoundaryCondition>): BoundaryCondition {
  return { ...emptyBC(), ...overrides }
}

const presets: {
  id: string
  name: string
  description: string
  icon: typeof Droplet
  conditions: () => BoundaryCondition[]
}[] = [
  {
    id: 'internal_flow',
    name: 'Internal Flow',
    description: 'Inlet velocity, outlet pressure, walls no-slip',
    icon: Droplet,
    conditions: () => [
      makeBc({ name: 'Inlet', patchName: 'inlet', type: 'velocityInlet', parameters: { velocity: [10, 0, 0] } }),
      makeBc({ name: 'Outlet', patchName: 'outlet', type: 'pressureOutlet', parameters: { pressure: 0 } }),
      makeBc({ name: 'Pareti', patchName: 'walls', type: 'wall' }),
    ],
  },
  {
    id: 'external_aero',
    name: 'External Aerodynamics',
    description: 'Farfield velocity, outlet pressure, body walls',
    icon: Wind,
    conditions: () => [
      makeBc({ name: 'Farfield', patchName: 'farfield', type: 'velocityInlet', parameters: { velocity: [30, 0, 0] } }),
      makeBc({ name: 'Outlet', patchName: 'outlet', type: 'pressureOutlet', parameters: { pressure: 0 } }),
      makeBc({ name: 'Corpo', patchName: 'body', type: 'wall' }),
    ],
  },
  {
    id: 'radiator_heat_exchanger',
    name: 'Radiatore / Scambiatore di calore',
    description: 'Aria in ingresso, alette calde, uscita — richiede solver con scambio termico',
    icon: Thermometer,
    conditions: () => [
      makeBc({ name: 'Ingresso aria', patchName: 'inlet', type: 'velocityInlet', parameters: { velocity: [5, 0, 0], temperatureType: 'fixedValue', temperature: 293 } }),
      makeBc({ name: 'Uscita aria', patchName: 'outlet', type: 'pressureOutlet', parameters: { pressure: 0, temperatureType: 'inletOutlet', temperature: 293 } }),
      makeBc({ name: 'Alette calde', patchName: 'hotFins', type: 'wall', parameters: { temperatureType: 'fixedValue', temperature: 350 } }),
      makeBc({ name: 'Condotto (isolato)', patchName: 'ductWalls', type: 'wall', parameters: { temperatureType: 'zeroGradient' } }),
    ],
  },
  {
    id: 'natural_convection',
    name: 'Natural Convection',
    description: 'Hot/cold walls, open boundaries — richiede solver con scambio termico',
    icon: Thermometer,
    conditions: () => [
      makeBc({ name: 'Parete calda', patchName: 'hotWall', type: 'wall', parameters: { temperatureType: 'fixedValue', temperature: 350 } }),
      makeBc({ name: 'Parete fredda', patchName: 'coldWall', type: 'wall', parameters: { temperatureType: 'fixedValue', temperature: 290 } }),
      makeBc({ name: 'Aperture', patchName: 'openings', type: 'pressureOutlet', parameters: { pressure: 0, temperatureType: 'inletOutlet', temperature: 293 } }),
    ],
  },
]

export function BCPresets({
  onApply,
  meshSettings,
  geometryFileName,
}: {
  onApply: (conditions: BoundaryCondition[]) => void
  meshSettings?: MeshSettings
  geometryFileName?: string | null
}) {
  const { t } = useI18n()
  const patches = meshSettings ? availablePatches(meshSettings, geometryFileName) : ['inlet', 'outlet', 'walls']
  const patchSet = new Set(patches)

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Preset')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          {presets.map((preset) => {
            const conds = preset.conditions()
            const applicable = conds.every((c) => patchSet.has(c.patchName))
            const missing = conds.map((c) => c.patchName).filter((p) => !patchSet.has(p))
            return (
              <button
                key={preset.id}
                onClick={() => applicable && onApply(conds)}
                disabled={!applicable}
                className={`w-full p-4 rounded-lg border text-left transition-all ${applicable ? 'hover:border-primary/50' : 'opacity-50 cursor-not-allowed'}`}
                title={applicable ? t('Sostituisce le BC correnti con questo set') : t('Patch mancanti: {missing}. Disponibili: {patches}.', { missing: missing.join(', '), patches: patches.join(', ') })}
              >
                <div className="flex items-center gap-3">
                  <preset.icon className="w-5 h-5 text-primary" />
                  <div>
                    <h3 className="font-medium text-sm mb-1">{t(preset.name)}</h3>
                    <p className="text-xs text-muted-foreground">{t(preset.description)}</p>
                    {!applicable && (
                      <p className="text-xs text-bad-strong mt-1">{t('Non applicabile: mancano {missing}', { missing: missing.join(', ') })}</p>
                    )}
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}