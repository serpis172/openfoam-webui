import React from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Wind, Droplet, Thermometer } from 'lucide-react'
import type { BoundaryCondition } from '@/types/boundaryConditions'
import { emptyBC } from './BCEditDialog'

function makeBc(overrides: Partial<BoundaryCondition>): BoundaryCondition {
  return { ...emptyBC(), ...overrides }
}

// I preset usano solo i patch che blockMesh crea sempre (inlet, outlet,
// walls). Prima usavano nomi come farfield/body/hotFins, che non esistono
// nella mesh di default: il backend li rifiuta (giustamente) e chi
// applicava un preset si trovava una config non valida. Il patch della
// geometria STL viene aggiunto automaticamente quando si seleziona il
// file, e i preset non lo rimuovono.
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
    description: 'Inlet a velocità imposta, outlet a pressione, pareti no-slip',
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
    description: 'Corrente in ingresso, uscita a pressione, pareti no-slip (il patch della geometria si aggiunge con lo STL)',
    icon: Wind,
    conditions: () => [
      makeBc({ name: 'Farfield', patchName: 'inlet', type: 'velocityInlet', parameters: { velocity: [30, 0, 0] } }),
      makeBc({ name: 'Outlet', patchName: 'outlet', type: 'pressureOutlet', parameters: { pressure: 0 } }),
      makeBc({ name: 'Pareti', patchName: 'walls', type: 'wall' }),
    ],
  },
  {
    id: 'radiator_heat_exchanger',
    name: 'Radiatore / Scambiatore di calore',
    description: 'Aria in ingresso, pareti calde, uscita — richiede solver con scambio termico (Fisica → Scambio termico)',
    icon: Thermometer,
    conditions: () => [
      makeBc({
        name: 'Ingresso aria',
        patchName: 'inlet',
        type: 'velocityInlet',
        parameters: { velocity: [5, 0, 0], temperatureType: 'fixedValue', temperature: 293 },
      }),
      makeBc({
        name: 'Uscita aria',
        patchName: 'outlet',
        type: 'pressureOutlet',
        parameters: { pressure: 0, temperatureType: 'inletOutlet', temperature: 293 },
      }),
      makeBc({
        name: 'Pareti calde',
        patchName: 'walls',
        type: 'wall',
        parameters: { temperatureType: 'fixedValue', temperature: 350 },
      }),
    ],
  },
  {
    id: 'natural_convection',
    name: 'Natural Convection',
    description: 'Pareti calde/fredde e aperture a pressione — richiede solver con scambio termico',
    icon: Thermometer,
    conditions: () => [
      makeBc({
        name: 'Apertura bassa',
        patchName: 'inlet',
        type: 'pressureInlet',
        parameters: { pressure: 0, temperatureType: 'inletOutlet', temperature: 293 },
      }),
      makeBc({
        name: 'Apertura alta',
        patchName: 'outlet',
        type: 'pressureOutlet',
        parameters: { pressure: 0, temperatureType: 'inletOutlet', temperature: 293 },
      }),
      makeBc({
        name: 'Pareti',
        patchName: 'walls',
        type: 'wall',
        parameters: { temperatureType: 'fixedValue', temperature: 350 },
      }),
    ],
  },
]

export function BCPresets({ onApply }: { onApply: (conditions: BoundaryCondition[]) => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Preset</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          {presets.map((preset) => (
            <button
              key={preset.id}
              onClick={() => onApply(preset.conditions())}
              className="w-full p-4 rounded-lg border text-left hover:border-primary/50 transition-all"
              title="Sostituisce le BC di inlet/outlet/walls; mantiene quelle della geometria"
            >
              <div className="flex items-center gap-3">
                <preset.icon className="w-5 h-5 text-primary" />
                <div>
                  <h3 className="font-medium text-sm mb-1">{preset.name}</h3>
                  <p className="text-xs text-muted-foreground">{preset.description}</p>
                </div>
              </div>
            </button>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}
