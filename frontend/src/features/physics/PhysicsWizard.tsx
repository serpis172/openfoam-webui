import React from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { useWizardStore } from '@/stores/wizardStore'
import { useI18n } from '@/i18n'

export function PhysicsWizard() {
  const { physicsConfig, setPhysicsConfig } = useWizardStore()
  const { t } = useI18n()

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Configurazione Fisica')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Analysis Type */}
        <div>
          <label className="block text-sm font-medium mb-2">
            {t('Tipo Analisi')}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => setPhysicsConfig({ analysisType: 'steady' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.analysisType === 'steady'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">Steady</h3>
              <p className="text-xs text-muted-foreground">
                {t('Stato stazionario')}
              </p>
            </button>
            <button
              onClick={() => setPhysicsConfig({ analysisType: 'transient' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.analysisType === 'transient'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">Transient</h3>
              <p className="text-xs text-muted-foreground">
                {t('Tempo-dipendente')}
              </p>
            </button>
          </div>
        </div>

        {/* Compressibility */}
        <div>
          <label className="block text-sm font-medium mb-2">
            {t('Comprimibilità')}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => setPhysicsConfig({ compressibility: 'incompressible' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.compressibility === 'incompressible'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">{t('Incomprimibile')}</h3>
              <p className="text-xs text-muted-foreground">
                {t('Densità costante (liquidi, gas a bassa velocità)')}
              </p>
            </button>
            <button
              onClick={() => setPhysicsConfig({ compressibility: 'compressible' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.compressibility === 'compressible'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">{t('Comprimibile')}</h3>
              <p className="text-xs text-muted-foreground">
                {t('Densità variabile (gas ad alta velocità)')}
              </p>
            </button>
          </div>

          {physicsConfig.compressibility === 'compressible' && (
            <div className="mt-3 p-3 border rounded-lg bg-muted/30">
              <label htmlFor="physics-pressure" className="block text-xs font-medium mb-1">
                {t('Pressione di riferimento (sovrapressione) [Pa]')}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="physics-pressure"
                  type="number"
                  className="w-40 px-3 py-2 rounded-lg border bg-background text-sm"
                  value={physicsConfig.pressure ?? 0}
                  onChange={e => setPhysicsConfig({ pressure: Number(e.target.value) })}
                />
                <span className="text-xs text-muted-foreground">
                  {t('sovrapressione rispetto a 1 atm')}
                </span>
              </div>
              <p className="text-[10px] text-muted-foreground mt-1">
                {t('0 = atmosfera. In 0/p (e 0/p_rgh per i buoyant) OpenFOAM riceve la pressione assoluta: {value} Pa.', { value: round((physicsConfig.pressure ?? 0) + ATMOSPHERIC_PRESSURE, 0) })}
              </p>
            </div>
          )}
        </div>

        {/* Multiphase */}
        <div>
          <label className="block text-sm font-medium mb-2">
            {t('Flusso bifase')}
          </label>
          <button
            onClick={() => setPhysicsConfig(
              physicsConfig.multiphase
                ? { multiphase: false, solver: 'simpleFoam' }
                : { multiphase: true, solver: 'interFoam' },
            )}
            className={`p-4 rounded-lg border-2 text-left transition-all w-full ${
              physicsConfig.multiphase
                ? 'border-primary bg-primary/5'
                : 'border-border hover:border-primary/50'
            }`}
          >
            <h3 className="font-medium text-sm mb-1">{t('Multifase (interFoam)')}</h3>
            <p className="text-xs text-muted-foreground">
              {t('Interfaccia libera tra due fluidi (VOF)')}
            </p>
          </button>

          {physicsConfig.multiphase && (
            <div className="mt-3 p-3 border rounded-lg bg-muted/30 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs">
                <span className="text-muted-foreground">{t('Densità fase 2 ρ₂ [kg/m³]')}</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  className="mt-1 w-full px-3 py-2 rounded-lg border bg-background text-sm"
                  value={physicsConfig.rho2 ?? 1.0}
                  onChange={e => setPhysicsConfig({ rho2: Number(e.target.value) })}
                />
              </label>
              <label className="block text-xs">
                <span className="text-muted-foreground">{t('Viscosità cinematica fase 2 ν₂ [m²/s]')}</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  className="mt-1 w-full px-3 py-2 rounded-lg border bg-background text-sm"
                  value={physicsConfig.nu2 ?? 1.48e-5}
                  onChange={e => setPhysicsConfig({ nu2: Number(e.target.value) })}
                />
              </label>
              <label className="block text-xs">
                <span className="text-muted-foreground">{t('Tensione superficiale σ [N/m]')}</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  className="mt-1 w-full px-3 py-2 rounded-lg border bg-background text-sm"
                  value={physicsConfig.surfaceTension ?? 0.07}
                  onChange={e => setPhysicsConfig({ surfaceTension: Number(e.target.value) })}
                />
              </label>
              <label className="block text-xs">
                <span className="text-muted-foreground">{t('Frazione iniziale α (0–1)')}</span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step="0.05"
                  className="mt-1 w-full px-3 py-2 rounded-lg border bg-background text-sm"
                  value={physicsConfig.initialAlpha ?? 0.5}
                  onChange={e => setPhysicsConfig({ initialAlpha: Number(e.target.value) })}
                />
              </label>
            </div>
          )}
        </div>

        {/* Thermal */}
        <div>
          <label className="block text-sm font-medium mb-2">
            {t('Trasferimento Termico')}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => setPhysicsConfig({ thermal: 'isothermal' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.thermal === 'isothermal'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">{t('Isotermo')}</h3>
              <p className="text-xs text-muted-foreground">
                {t('Temperatura costante')}
              </p>
            </button>
            <button
              onClick={() => setPhysicsConfig({ thermal: 'heatTransfer' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.thermal === 'heatTransfer'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">Heat Transfer</h3>
              <p className="text-xs text-muted-foreground">
                {t('Con trasferimento di calore')}
              </p>
            </button>
          </div>

          {physicsConfig.thermal === 'heatTransfer' && (
            <div className="mt-3 p-3 border rounded-lg space-y-3 bg-muted/30">
              {physicsConfig.materialId !== 'air' && (
                <p className="text-xs text-amber-800">
                  {t('Il fluido selezionato è "{material}": lo scambio termico qui è supportato solo con Aria (richiede un modello a gas perfetto). Cambia fluido nel passo Materiale.', { material: physicsConfig.materialId })}
                </p>
              )}
              <div>
                <label htmlFor="physics-temperature" className="block text-xs font-medium mb-1">{t('Temperatura ambiente/riferimento')}</label>
                <div className="flex items-center gap-2">
                  <input
                    id="physics-temperature"
                    type="number"
                    className="w-32 px-3 py-2 rounded-lg border bg-background text-sm"
                    value={physicsConfig.temperature ?? 300}
                    onChange={e => setPhysicsConfig({ temperature: Number(e.target.value) })}
                  />
                  <span className="text-xs text-muted-foreground">
                    {t('K ({value} °C)', { value: round((physicsConfig.temperature ?? 300) - 273.15) })}
                  </span>
                </div>
                <p className="text-[10px] text-muted-foreground mt-1">
                  {t('Temperatura del fluido in ingresso, se non impostata diversamente nella boundary condition.')}
                </p>
              </div>
              <div>
                <label htmlFor="physics-gravity" className="block text-xs font-medium mb-1">{t('Direzione gravità')}</label>
                <select
                  id="physics-gravity"
                  className="w-full px-3 py-2 rounded-lg border bg-background text-sm"
                  value={(physicsConfig.gravity ?? [0, 0, -9.81]).join(',')}
                  onChange={e => setPhysicsConfig({ gravity: e.target.value.split(',').map(Number) as [number, number, number] })}
                >
                  <option value="0,0,-9.81">{t('-Z (convenzione ingegneristica standard)')}</option>
                  <option value="0,-9.81,0">-Y</option>
                  <option value="0,0,9.81">{t('+Z (capovolto)')}</option>
                </select>
                <p className="text-[10px] text-muted-foreground mt-1">
                  {t('Rilevante per convezione naturale: determina dove "sale" l\'aria calda.')}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Turbulence Model */}
        <div>
          <label className="block text-sm font-medium mb-2">
            {t('Modello Turbolenza')}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => setPhysicsConfig({ turbulenceModel: 'laminar' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.turbulenceModel === 'laminar'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">{t('Laminare')}</h3>
              <p className="text-xs text-muted-foreground">
                {t('Flusso ordinato, basso Reynolds')}
              </p>
            </button>
            <button
              onClick={() => setPhysicsConfig({ turbulenceModel: 'kOmegaSST' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.turbulenceModel === 'kOmegaSST'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">k-ω SST</h3>
              <p className="text-xs text-muted-foreground">
                {t('Robusto e accurato, consigliato')}
              </p>
            </button>
            <button
              onClick={() => setPhysicsConfig({ turbulenceModel: 'kEpsilon' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.turbulenceModel === 'kEpsilon'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">k-ε</h3>
              <p className="text-xs text-muted-foreground">
                {t('Standard industriale')}
              </p>
            </button>
            <button
              onClick={() => setPhysicsConfig({ turbulenceModel: 'SpalartAllmaras' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.turbulenceModel === 'SpalartAllmaras'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">Spalart-Allmaras</h3>
              <p className="text-xs text-muted-foreground">
                {t('Ottimo per aerodinamica')}
              </p>
            </button>
            <button
              onClick={() => setPhysicsConfig({ turbulenceModel: 'LES' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.turbulenceModel === 'LES'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">LES (WALE)</h3>
              <p className="text-xs text-muted-foreground">
                {t('Simulazione delle grandi vortici, transient consigliato')}
              </p>
            </button>
            <button
              onClick={() => setPhysicsConfig({ turbulenceModel: 'DES' })}
              className={`p-4 rounded-lg border-2 text-left transition-all ${
                physicsConfig.turbulenceModel === 'DES'
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50'
              }`}
            >
              <h3 className="font-medium text-sm mb-1">DES (k-ω SST)</h3>
              <p className="text-xs text-muted-foreground">
                {t('Ibrido RAS/LES per flussi separati')}
              </p>
            </button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

const ATMOSPHERIC_PRESSURE = 101325

function round(n: number, decimals = 1): number {
  const f = Math.pow(10, decimals)
  return Math.round(n * f) / f
}