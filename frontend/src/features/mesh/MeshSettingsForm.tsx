import React, { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Plus, Trash2, AlertTriangle, Loader2, Wand2 } from 'lucide-react'
import type { MeshSettings } from '@/types/mesh'
import { baseCellSize, cellSizeAtLevel, estimateCellCount } from '@/lib/meshEstimate'
import { domainApi } from '@/api/domain'

// Le tre scelte erano tre colonne fisse: a finestre da 1024px ogni colonna
// era larga ~110px e "snappyHexMesh" usciva dal proprio riquadro,
// sovrapponendosi al titolo della successiva. Una riga per mesher (titolo a
// sinistra, descrizione a destra) regge qualunque larghezza.
const MESH_TYPES: { id: MeshSettings['meshType']; name: string; description: string }[] = [
  {
    id: 'blockMesh',
    name: 'blockMesh',
    description: 'Mesh strutturata uniforme, per domini semplici',
  },
  {
    id: 'snappyHexMesh',
    name: 'snappyHexMesh',
    description: 'Mesh automatica da STL, con raffinamento locale',
  },
  {
    id: 'cfMesh',
    name: 'cfMesh',
    description: 'cartesianMesh: robusta su STL “sporchi” e geometrie complesse',
  },
]

interface MeshSettingsFormProps {
  settings: MeshSettings
  onChange: (settings: Partial<MeshSettings>) => void
  /** Progetto sul server: serve al calcolo del dominio automatico, che legge
   * il bounding box dell'STL gia' caricato. */
  projectId?: string
  stlFileName?: string | null
}

function round(n: number, decimals = 4): number {
  const f = Math.pow(10, decimals)
  return Math.round(n * f) / f
}

export function MeshSettingsForm({ settings, onChange, projectId, stlFileName }: MeshSettingsFormProps) {
  const [domainBusy, setDomainBusy] = useState(false)
  const [domainError, setDomainError] = useState<string | null>(null)
  const [domainInfo, setDomainInfo] = useState<
    { reference: number; blockage: number } | null
  >(null)

  const computeDomain = async () => {
    if (!projectId) {
      setDomainError('Apri un progetto per calcolare il dominio dalla geometria.')
      return
    }

    setDomainBusy(true)
    setDomainError(null)

    try {
      const suggestion = await domainApi.suggest(projectId, {
        stl_file: stlFileName ?? '',
        upstream: settings.domainUpstream,
        downstream: settings.domainDownstream,
        lateral: settings.domainLateral,
        vertical: settings.domainVertical,
        // La dimensione di cella dello slider e' anche il passo del dominio:
        // cosi' i conteggi proposti corrispondono a quello che l'utente
        // stava gia' guardando.
        cell_size: settings.globalSize,
      })

      onChange({
        domainMin: suggestion.domain_min,
        domainMax: suggestion.domain_max,
        cells: suggestion.cells,
      })
      setDomainInfo({
        reference: suggestion.reference_length,
        blockage: suggestion.blockage_ratio,
      })
    } catch (error: any) {
      setDomainError(error?.message ?? 'Calcolo del dominio non riuscito')
    } finally {
      setDomainBusy(false)
    }
  }

  const base = baseCellSize(settings)
  const avgBase = (base[0] + base[1] + base[2]) / 3
  const estimate = estimateCellCount(settings)

  // ponytail: prima "Dimensione Cella Globale" e "Numero Celle" erano
  // due controlli scollegati - muovere lo slider non cambiava nulla di
  // quello che veniva davvero meshato. Ora lo slider guida i conteggi,
  // come fa SimFlow (specifichi una dimensione, il numero di celle
  // per riempire il dominio viene calcolato per te).
  const applyGlobalSize = (size: number) => {
    const cells: [number, number, number] = [0, 1, 2].map(i => {
      const span = Math.abs(settings.domainMax[i] - settings.domainMin[i])
      return Math.max(1, Math.round(span / size))
    }) as [number, number, number]
    onChange({ globalSize: size, cells })
  }

  const addRefinementDistance = () => {
    const lastLevel = settings.refinementDistances.length > 0
      ? settings.refinementDistances[settings.refinementDistances.length - 1].level
      : settings.surfaceRefinement
    onChange({
      refinementDistances: [
        ...settings.refinementDistances,
        { distance: avgBase * 2, level: Math.max(0, lastLevel - 1) },
      ],
    })
  }

  const updateRefinementDistance = (index: number, patch: Partial<{ distance: number; level: number }>) => {
    const next = settings.refinementDistances.map((d, i) => (i === index ? { ...d, ...patch } : d))
    onChange({ refinementDistances: next })
  }

  const removeRefinementDistance = (index: number) => {
    onChange({ refinementDistances: settings.refinementDistances.filter((_, i) => i !== index) })
  }

  const addRefinementBox = () => {
    const n = settings.refinementBoxes.length + 1
    onChange({
      refinementBoxes: [
        ...settings.refinementBoxes,
        {
          name: `region${n}`,
          min: [settings.domainMin[0] * 0.3, settings.domainMin[1] * 0.5, settings.domainMin[2] * 0.5] as [number, number, number],
          max: [settings.domainMax[0] * 0.3, settings.domainMax[1] * 0.5, settings.domainMax[2] * 0.5] as [number, number, number],
          level: settings.surfaceRefinement,
        },
      ],
    })
  }

  const updateRefinementBox = (index: number, patch: Partial<MeshSettings['refinementBoxes'][number]>) => {
    const next = settings.refinementBoxes.map((b, i) => (i === index ? { ...b, ...patch } : b))
    onChange({ refinementBoxes: next })
  }

  const removeRefinementBox = (index: number) => {
    onChange({ refinementBoxes: settings.refinementBoxes.filter((_, i) => i !== index) })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Parametri Mesh</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div>
          <label className="block text-sm font-medium mb-2">Tipo Mesh</label>
          <div className="space-y-2">
            {MESH_TYPES.map(option => (
              <button
                key={option.id}
                type="button"
                onClick={() => onChange({ meshType: option.id })}
                className={`flex w-full items-start gap-3 rounded-lg border-2 p-3 text-left transition-all ${
                  settings.meshType === option.id ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'
                }`}
              >
                <h3 className="w-32 shrink-0 text-sm font-medium">{option.name}</h3>
                <p className="text-xs text-muted-foreground">{option.description}</p>
              </button>
            ))}
          </div>

          {settings.meshType === 'cfMesh' && (
            <div className="mt-3 space-y-2">
              <span className="block text-sm font-medium">Cosa meshare</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onChange({ cfmeshDomain: 'external' })}
                  className={`p-3 rounded-lg border-2 text-left transition-all ${
                    settings.cfmeshDomain === 'external'
                      ? 'border-primary bg-primary/5'
                      : 'border-border hover:border-primary/50'
                  }`}
                >
                  <h4 className="font-medium text-sm mb-1">Esterno (aerodinamica)</h4>
                  <p className="text-xs text-muted-foreground">
                    Il fluido attorno all'oggetto: dominio box + geometria in cavità
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onChange({ cfmeshDomain: 'internal' })}
                  className={`p-3 rounded-lg border-2 text-left transition-all ${
                    settings.cfmeshDomain === 'internal'
                      ? 'border-primary bg-primary/5'
                      : 'border-border hover:border-primary/50'
                  }`}
                >
                  <h4 className="font-medium text-sm mb-1">Interno</h4>
                  <p className="text-xs text-muted-foreground">
                    Il volume racchiuso dallo STL (condotti, valvole)
                  </p>
                </button>
              </div>

              <p className="text-[11px] text-muted-foreground">
                `cartesianMesh` mescola sempre il volume <strong>delimitato</strong> dalla
                superficie. In modalità esterna il dominio (Min/Max qui sotto) diventa il box
                del tunnel e le patch prendono i nomi <code className="font-mono">inlet</code>{' '}
                (faccia a x-min), <code className="font-mono">outlet</code> (le altre cinque) e{' '}
                <code className="font-mono">walls</code> (l'oggetto), così le boundary condition
                di default restano valide.
              </p>

              <div>
                <label className="block text-sm font-medium mb-2">
                  Dimensione minima cella (m)
                </label>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  placeholder="automatica"
                  value={settings.minCellSize ?? ''}
                  onChange={(e) => {
                    const value = e.target.value === '' ? null : parseFloat(e.target.value)
                    onChange({ minCellSize: value !== null && Number.isFinite(value) && value > 0 ? value : null })
                  }}
                  className="w-full px-3 py-2 rounded-lg border bg-background text-sm"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  <code className="font-mono">minCellSize</code> di <code className="font-mono">meshDict</code>:
                  nessuna cella scende sotto questo valore. Vuoto = derivato dal raffinamento di
                  superficie (cfMesh rifiuta un minimo piu' grande della cella di bordo, il backend lo
                  limita comunque).
                </p>
              </div>
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm font-medium mb-2">
            Dimensione Cella Base: {settings.globalSize} m
          </label>
          <input
            type="range"
            min="0.01"
            max="1"
            step="0.01"
            value={settings.globalSize}
            onChange={(e) => applyGlobalSize(parseFloat(e.target.value))}
            className="w-full"
          />
          <div className="flex justify-between text-xs text-muted-foreground mt-1">
            <span>Fine (0.01m)</span>
            <span>Grossolana (1m)</span>
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            Celle calcolate sul dominio attuale: {settings.cells.join(' × ')} = {(settings.cells[0] * settings.cells[1] * settings.cells[2]).toLocaleString()} celle base
          </p>
        </div>

        {settings.meshType !== 'blockMesh' && (
          <>
            <div>
              <label className="block text-sm font-medium mb-2">
                Raffinamento Superficiale: Livello {settings.surfaceRefinement}
                {' '}<span className="text-muted-foreground font-normal">(~{round(cellSizeAtLevel(avgBase, settings.surfaceRefinement) * 1000, 2)} mm sulla superficie)</span>
              </label>
              <input
                type="range" min="1" max="8" step="1"
                value={settings.surfaceRefinement}
                onChange={(e) => onChange({ surfaceRefinement: parseInt(e.target.value) })}
                className="w-full"
              />
            </div>

            <div className="border rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-medium text-sm">Raffinamento graduato per distanza</h3>
                <Button variant="outline" size="sm" onClick={addRefinementDistance} className="gap-1">
                  <Plus className="w-3.5 h-3.5" />
                  Aggiungi fascia
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Ogni fascia dice "entro questa distanza dal modello, usa questo livello". Livelli più alti = celle più piccole. Oltre l'ultima fascia si torna alla cella base.
              </p>

              {settings.refinementDistances.length === 0 && (
                <p className="text-xs text-muted-foreground italic">
                  Nessuna fascia definita: tutta la superficie usa il livello {settings.surfaceRefinement} sopra, senza transizione graduale verso l'esterno.
                </p>
              )}

              {settings.refinementDistances.map((d, i) => (
                <div key={i} className="flex items-center gap-2">
                  <div className="flex-1">
                    <label className="block text-[10px] text-muted-foreground">Distanza dal modello (m)</label>
                    <input
                      type="number" step="0.01" min="0.001"
                      value={d.distance}
                      onChange={(e) => updateRefinementDistance(i, { distance: parseFloat(e.target.value) || 0.01 })}
                      className="w-full px-2 py-1.5 rounded-lg border bg-background text-sm"
                    />
                  </div>
                  <div className="flex-1">
                    <label className="block text-[10px] text-muted-foreground">Livello</label>
                    <input
                      type="number" step="1" min="0" max="10"
                      value={d.level}
                      onChange={(e) => updateRefinementDistance(i, { level: parseInt(e.target.value) || 0 })}
                      className="w-full px-2 py-1.5 rounded-lg border bg-background text-sm"
                    />
                  </div>
                  <div className="flex-1 text-xs text-muted-foreground pt-4">
                    ≈ {round(cellSizeAtLevel(avgBase, d.level) * 1000, 2)} mm
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => removeRefinementDistance(i)} className="mt-4">
                    <Trash2 className="w-4 h-4 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="border rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-medium text-sm">Regioni di raffinamento (es. scia)</h3>
                <Button variant="outline" size="sm" onClick={addRefinementBox} className="gap-1">
                  <Plus className="w-3.5 h-3.5" />
                  Aggiungi box
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Box indipendenti dalla geometria: utile per raffinare una zona (la scia dietro un'auto o un'ala) senza legarla alla superficie. Visibili nel pannello Mesh a fianco.
              </p>

              {settings.refinementBoxes.map((box, i) => (
                <div key={i} className="border rounded-lg p-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={box.name}
                      onChange={(e) => updateRefinementBox(i, { name: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') })}
                      className="flex-1 px-2 py-1.5 rounded-lg border bg-background text-sm font-mono"
                    />
                    <div className="w-20">
                      <input
                        type="number" step="1" min="0" max="10"
                        value={box.level}
                        onChange={(e) => updateRefinementBox(i, { level: parseInt(e.target.value) || 0 })}
                        className="w-full px-2 py-1.5 rounded-lg border bg-background text-sm"
                        title="Livello"
                      />
                    </div>
                    <Button variant="ghost" size="icon" onClick={() => removeRefinementBox(i)}>
                      <Trash2 className="w-4 h-4 text-destructive" />
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-muted-foreground">Min (x y z)</label>
                      <input
                        type="text"
                        value={box.min.join(' ')}
                        onChange={(e) => {
                          const v = e.target.value.split(/\s+/).map(Number)
                          if (v.length === 3 && v.every(n => !Number.isNaN(n))) updateRefinementBox(i, { min: v as [number, number, number] })
                        }}
                        className="w-full px-2 py-1.5 rounded-lg border bg-background text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-muted-foreground">Max (x y z)</label>
                      <input
                        type="text"
                        value={box.max.join(' ')}
                        onChange={(e) => {
                          const v = e.target.value.split(/\s+/).map(Number)
                          if (v.length === 3 && v.every(n => !Number.isNaN(n))) updateRefinementBox(i, { max: v as [number, number, number] })
                        }}
                        className="w-full px-2 py-1.5 rounded-lg border bg-background text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {settings.meshType === 'snappyHexMesh' && (
            <div>
              <label className="block text-sm font-medium mb-2">Punto nel fluido (locationInMesh)</label>
              <input
                type="text"
                value={settings.locationInMesh.join(' ')}
                onChange={(e) => {
                  const values = e.target.value.split(/\s+/).map(Number)
                  if (values.length === 3 && values.every(n => !Number.isNaN(n))) {
                    onChange({ locationInMesh: values as [number, number, number] })
                  }
                }}
                className="w-full px-3 py-2 rounded-lg border bg-background font-mono text-sm"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Deve stare <strong>dentro il dominio</strong> e <strong>fuori dalla geometria</strong>: dice a
                snappyHexMesh quale regione è fluido. Il default è un angolo del dominio; l'origine
                cade quasi sempre dentro il solido e produce una mesh a 0 celle.
              </p>
            </div>
            )}

            <div>
              <label className="block text-sm font-medium mb-2">Boundary Layers: {settings.boundaryLayers}</label>
              <input
                type="range" min="0" max="20" step="1"
                value={settings.boundaryLayers}
                onChange={(e) => onChange({ boundaryLayers: parseInt(e.target.value) })}
                className="w-full"
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">Spessore Primo Layer (m)</label>
              <input
                type="number" value={settings.firstLayerThickness}
                onChange={(e) => onChange({ firstLayerThickness: parseFloat(e.target.value) })}
                step="0.0001"
                className="w-full px-3 py-2 rounded-lg border bg-background focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">Growth Ratio: {settings.growthRatio}</label>
              <input
                type="range" min="1.0" max="2.0" step="0.05"
                value={settings.growthRatio}
                onChange={(e) => onChange({ growthRatio: parseFloat(e.target.value) })}
                className="w-full"
              />
            </div>
          </>
        )}

        <div className="space-y-4">
          <h3 className="font-medium">Dominio Computazionale</h3>

          {/* Il dominio si dimensiona rispetto all'oggetto (1 lunghezza a
              monte, 3 a valle, 1 lateralmente), non in metri assoluti: i
              moltiplicatori qui sotto sono quelli, e il calcolo lo fa il
              backend sul bounding box dell'STL gia' caricato. */}
          <div className="border rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-medium">Dominio automatico dal modello</h4>
                <p className="text-xs text-muted-foreground">
                  Margini in lunghezze di riferimento (l'estensione in x dell'oggetto).
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 shrink-0"
                onClick={() => void computeDomain()}
                disabled={domainBusy}
                title={stlFileName ? `Geometria: ${stlFileName}` : 'Carica e seleziona una geometria STL'}
              >
                {domainBusy
                  ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  : <Wand2 className="w-3.5 h-3.5" />}
                Calcola
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {([
                { key: 'domainUpstream', label: 'A monte (L)' },
                { key: 'domainDownstream', label: 'A valle (L)' },
                { key: 'domainLateral', label: 'Laterale (L)' },
                { key: 'domainVertical', label: 'Verticale (L)' },
              ] as const).map(field => (
                <div key={field.key}>
                  <label className="block text-[10px] text-muted-foreground">{field.label}</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={settings[field.key]}
                    onChange={(e) =>
                      onChange({ [field.key]: Math.max(0, parseFloat(e.target.value) || 0) } as Partial<MeshSettings>)
                    }
                    className="w-full px-2 py-1.5 rounded-lg border bg-background text-sm"
                  />
                </div>
              ))}
            </div>

            {domainInfo && (
              <p className="text-xs text-muted-foreground">
                Lunghezza di riferimento: <span className="font-mono">{domainInfo.reference.toPrecision(4)} m</span>
                {' · '}rapporto di blocco:{' '}
                <span className={domainInfo.blockage > 0.05 ? 'text-amber-600 font-medium' : 'font-mono'}>
                  {(domainInfo.blockage * 100).toFixed(1)}%
                </span>
                {domainInfo.blockage > 0.05 && ' — sopra il 5% i contorni influenzano il risultato'}
              </p>
            )}

            {domainError && (
              <p className="text-xs text-destructive">{domainError}</p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-muted-foreground mb-1">Min (x y z)</label>
              <input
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
              <label className="block text-xs text-muted-foreground mb-1">Max (x y z)</label>
              <input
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
          <label className="block text-sm font-medium mb-2">Processori: {settings.processors}</label>
          <input
            type="range" min="1" max="64" step="1"
            value={settings.processors}
            onChange={(e) => onChange({ processors: parseInt(e.target.value) })}
            className="w-full"
          />
        </div>

        <div className="border-t pt-4">
          <div className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Stima celle finali (approssimata)</span>
            <span className="font-semibold">{estimate.withRefinement.toLocaleString()}</span>
          </div>
          {estimate.withRefinement > 15_000_000 && (
            <div className="flex items-start gap-2 text-amber-600 text-xs mt-2 bg-amber-50 rounded-lg p-2">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>Mesh molto grande: il meshing può richiedere parecchia RAM e tempo. Considera di alzare la dimensione cella base o ridurre i livelli di raffinamento.</span>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
