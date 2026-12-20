import React from 'react'
import { PhysicsWizard } from './PhysicsWizard'
import { MaterialSelector } from './MaterialSelector'
import { SolverRecommendation } from './SolverRecommendation'
import { useI18n } from '@/i18n'

export function PhysicsPage() {
  const { t } = useI18n()
  return (
    <div className="p-4 space-y-6">
      <div>
        <h2 className="text-xl font-bold mb-1">{t('Fisica')}</h2>
        <p className="text-sm text-muted-foreground">
          {t('Configura la fisica della simulazione')}
        </p>
      </div>

      <PhysicsWizard />

      {/* Una colonna sola: nel pannello stretto due schede affiancate
          schiacciavano materiale e solver consigliato e il testo usciva. */}
      <div className="space-y-6 min-w-0">
        <MaterialSelector />
        <SolverRecommendation />
      </div>
    </div>
  )
}