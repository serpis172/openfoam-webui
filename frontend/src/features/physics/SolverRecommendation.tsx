import React, { useEffect } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { useWizardStore } from '@/stores/wizardStore'
import { AERO_ASSUMPTIONS, estimateAero } from '@/lib/aeroEstimates'
import { useI18n } from '@/i18n'

const REGIME_LABEL = {
  laminar: 'Laminare',
  transitional: 'Transizione',
  turbulent: 'Turbolento',
} as const

// Valori usati quando il progetto non ne ha ancora salvati: aria a 15 °C,
// 10 m/s su 1 m. Sono modificabili qui sotto — non sono più "nascosti".
const DEFAULT_REFERENCE = {
  velocity: 10,
  length: 1,
  density: 1.225,
  viscosity: 1.5e-5,
}

function getRecommendedSolver(physicsConfig: ReturnType<typeof useWizardStore.getState>['physicsConfig']) {
  if (physicsConfig.multiphase) {
    return 'interFoam'
  }

  if (physicsConfig.compressibility === 'compressible') {
    return physicsConfig.analysisType === 'steady' ? 'rhoSimpleFoam' : 'rhoPimpleFoam'
  }

  if (physicsConfig.thermal === 'heatTransfer') {
    return physicsConfig.analysisType === 'steady' ? 'buoyantSimpleFoam' : 'buoyantPimpleFoam'
  }

  return physicsConfig.analysisType === 'steady' ? 'simpleFoam' : 'pimpleFoam'
}

function formatLength(meters: number): string {
  if (meters >= 0.01) return `${(meters * 1000).toFixed(3)} mm`
  return `${(meters * 1e6).toFixed(1)} µm`
}

export function SolverRecommendation() {
  const { physicsConfig, setPhysicsConfig } = useWizardStore()
  const { t } = useI18n()
  const solver = getRecommendedSolver(physicsConfig)

  const reference = { ...DEFAULT_REFERENCE, ...(physicsConfig.referenceValues ?? {}) }

  // Le stime sono informative: non toccano mesh né boundary condition.
  // Velocità, lunghezza e viscosità vengono dai valori di riferimento del
  // progetto, che ora sono modificabili da qui.
  const aero = estimateAero({
    velocity: reference.velocity,
    length: reference.length,
    nu: reference.viscosity,
  })

  const updateReference = (patch: Partial<typeof DEFAULT_REFERENCE>) => {
    setPhysicsConfig({ referenceValues: { ...reference, ...patch } })
  }

  // ponytail: prima questo pannello CALCOLAVA il solver consigliato ma
  // non lo scriveva mai in physicsConfig.solver - l'utente vedeva
  // "rhoPimpleFoam" qui e la config salvata restava "simpleFoam" (il
  // default), silenziosamente sbagliata. Ora quello che si vede e'
  // quello che si salva.
  useEffect(() => {
    if (physicsConfig.solver !== solver) {
      setPhysicsConfig({ solver })
    }
  }, [solver, physicsConfig.solver, setPhysicsConfig])

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Solver Raccomandato')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="p-4 rounded-lg bg-primary/5 border-2 border-primary min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="font-mono font-semibold text-lg break-all">{solver}</h3>
            <Badge variant="success">{t('Raccomandato')}</Badge>
          </div>
          <p className="text-sm text-muted-foreground mb-4">
            {solver === 'simpleFoam' && t('Solver steady-state per flussi incomprimibili turbolenti')}
            {solver === 'pimpleFoam' && t('Solver transient per flussi incomprimibili')}
            {solver === 'rhoSimpleFoam' && t('Solver steady-state per flussi comprimibili')}
            {solver === 'rhoPimpleFoam' && t('Solver transient per flussi comprimibili')}
            {solver === 'buoyantSimpleFoam' && t('Solver steady-state con trasferimento di calore e buoyancy')}
            {solver === 'buoyantPimpleFoam' && t('Solver transient con trasferimento di calore e buoyancy')}
            {solver === 'interFoam' && t('Solver bifase per flussi con interfaccia libera (VOF)')}
          </p>

          <div className="space-y-2 text-sm">
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
              <span className="text-muted-foreground">{t('Tipo:')}</span>
              <span className="break-words text-right">{physicsConfig.analysisType}</span>
            </div>
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
              <span className="text-muted-foreground">{t('Comprimibilità:')}</span>
              <span className="break-words text-right">{physicsConfig.compressibility}</span>
            </div>
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
              <span className="text-muted-foreground">{t('Termico:')}</span>
              <span className="break-words text-right">{physicsConfig.thermal}</span>
            </div>
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
              <span className="text-muted-foreground">{t('Turbolenza:')}</span>
              <span className="break-words text-right">{physicsConfig.turbulenceModel}</span>
            </div>
          </div>

          {/* Valori di riferimento: prima erano fissi (10 m/s, 1 m) e non
              modificabili, quindi la stima parlava di un caso che non era
              quello dell'utente. */}
          <div className="mt-4 border-t pt-3">
            <p className="text-xs font-medium mb-2">{t('Valori di riferimento')}</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="block">
                <span className="text-muted-foreground">{t('Velocità [m/s]')}</span>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  className="mt-1 w-full px-2 py-1.5 rounded-lg border bg-background text-sm"
                  value={reference.velocity}
                  onChange={e => updateReference({ velocity: Number(e.target.value) })}
                />
              </label>
              <label className="block">
                <span className="text-muted-foreground">{t('Lunghezza [m]')}</span>
                <input
                  type="number"
                  min={0}
                  step={0.01}
                  className="mt-1 w-full px-2 py-1.5 rounded-lg border bg-background text-sm"
                  value={reference.length}
                  onChange={e => updateReference({ length: Number(e.target.value) })}
                />
              </label>
              <label className="block">
                <span className="text-muted-foreground">{t('ν [m²/s]')}</span>
                <input
                  type="number"
                  min={0}
                  step={1e-6}
                  className="mt-1 w-full px-2 py-1.5 rounded-lg border bg-background text-sm"
                  value={reference.viscosity}
                  onChange={e => updateReference({ viscosity: Number(e.target.value) })}
                />
              </label>
            </div>
            <p className="text-[10px] text-muted-foreground mt-1">
              {t('La lunghezza è quella caratteristica del caso (corda, diametro o lunghezza del dominio), non sempre 1 m.')}
            </p>
          </div>

          {aero ? (
            <div className="mt-4 border-t pt-3 space-y-2 text-xs">
              <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                <span className="text-muted-foreground">{t('Reynolds stimato:')}</span>
                <span className="font-mono break-all text-right">
                  {aero.reynolds.toExponential(2)} (U·L/ν)
                </span>
              </div>
              <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                <span className="text-muted-foreground">{t('Regime:')}</span>
                <span>{t(REGIME_LABEL[aero.regime])}</span>
              </div>

              {aero.wallEstimateApplicable && aero.firstLayerYPlus1 !== null && aero.firstLayerYPlus30 !== null ? (
                <>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('Prima cella (y+ = 1):')}</span>
                    <span className="font-mono">{formatLength(aero.firstLayerYPlus1)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('Prima cella (y+ = 30):')}</span>
                    <span className="font-mono">{formatLength(aero.firstLayerYPlus30)}</span>
                  </div>
                </>
              ) : (
                <p className="text-[10px] text-muted-foreground">
                  {t('Stima della prima cella non mostrata: la correlazione usata descrive uno strato limite turbolento e in regime laminare non è applicabile.')}
                </p>
              )}

              <p className="text-[10px] text-muted-foreground pt-1">{t(aero.advice)}</p>

              <div className="pt-1">
                <p className="text-[10px] font-medium text-muted-foreground">{t('Ipotesi:')}</p>
                <ul className="list-disc pl-4 text-[10px] text-muted-foreground space-y-0.5">
                  {AERO_ASSUMPTIONS.map(line => (
                    <li key={line}>{t(line)}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <p className="mt-4 border-t pt-3 text-[10px] text-muted-foreground">
              {t('Stima non disponibile: servono velocità, lunghezza e viscosità maggiori di zero.')}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  )
}