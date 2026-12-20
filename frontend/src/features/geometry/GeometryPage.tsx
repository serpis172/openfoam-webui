import { GeometryUpload } from './GeometryUpload'
import { GeometryStats } from './GeometryStats'
import { GeometryValidation } from './GeometryValidation'
import { GeometryAnalysis } from './GeometryAnalysis'
import { GeometryScaleCard } from './GeometryScaleCard'
import { GeometryTransformCard } from './GeometryTransformCard'
import { NamedSelectionsCard } from './NamedSelectionsCard'
import { useParams } from 'react-router-dom'
import { useViewportStore } from '@/stores/viewportStore'
import { useI18n } from '@/i18n'

/** L'anteprima 3D vive nel viewport centrale persistente (ProjectLayout):
 * qui solo upload, statistiche e analisi. Le statistiche arrivano dallo
 * stesso parse STL del viewport (un solo caricamento del file). */
export function GeometryPage() {
  const { t } = useI18n()
  const { projectId = '' } = useParams<{ projectId: string }>()
  const { geometryStats, geometryValidation } = useViewportStore()
  const id = projectId

  return (
    <div className="p-4 space-y-4">
      <div>
        <h2 className="text-xl font-bold">{t('Geometria')}</h2>
        <p className="text-sm text-muted-foreground">{t('Carica l\'STL, controllalo e ricava i parametri di mesh.')}</p>
      </div>
      <GeometryUpload projectId={id} />
      <GeometryAnalysis projectId={id} />
      <GeometryScaleCard projectId={id} />
      <GeometryTransformCard projectId={id} />
      <NamedSelectionsCard />
      <GeometryStats stats={geometryStats} />
      <GeometryValidation validation={geometryValidation} />
    </div>
  )
}