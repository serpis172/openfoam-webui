import React from 'react'
import { Layers, Palette, Wind, Radio } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'

const VIEWER_CONTROLS = [
  {
    icon: Palette,
    label: 'Campo',
    description: 'pressione, velocità, k, omega — dipende dai campi scritti dal solver',
  },
  {
    icon: Layers,
    label: 'Range colore',
    description: 'completo (min/max) oppure 2–98%, che ignora le celle fuori scala',
  },
  {
    icon: Wind,
    label: 'Viste',
    description: 'superfici delle patch, sezione/iso-superficie/linee di flusso sul volume',
  },
  {
    icon: Radio,
    label: 'Live e animazione',
    description: 'segue l\'ultimo risultato mentre il solver gira, o riproduce i tempi salvati',
  },
]

export function ResultsControls() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Controlli Visualizzazione</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground mb-4">
          File, campo, vista e camera si comandano dalla barra sopra il viewer 3D.
          Qui sotto cosa contiene ciascun controllo.
        </p>

        <div className="space-y-3">
          {VIEWER_CONTROLS.map(({ icon: Icon, label, description }) => (
            <div key={label} className="flex gap-3">
              <Icon className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" />
              <div>
                <p className="text-sm font-medium">{label}</p>
                <p className="text-xs text-muted-foreground">{description}</p>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}
