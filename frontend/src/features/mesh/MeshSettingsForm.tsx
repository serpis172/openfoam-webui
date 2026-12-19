import React from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import type { MeshSettings } from '@/types/mesh'
import { useI18n } from '@/i18n'
import { MeshTypeSection } from './MeshTypeSection'
import { RefinementSection } from './RefinementSection'
import { MeshDomainSection } from './MeshDomainSection'

interface MeshSettingsFormProps {
  settings: MeshSettings
  onChange: (settings: Partial<MeshSettings>) => void
}

/** Form mesh diviso in sotto-componenti (Fase C2, 16° ciclo):
 * tipo/size, raffinamenti e layer, dominio e stime. */
export function MeshSettingsForm({ settings, onChange }: MeshSettingsFormProps) {
  const { t } = useI18n()

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Parametri Mesh')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <MeshTypeSection settings={settings} onChange={onChange} />
        <RefinementSection settings={settings} onChange={onChange} />
        <MeshDomainSection settings={settings} onChange={onChange} />
      </CardContent>
    </Card>
  )
}
