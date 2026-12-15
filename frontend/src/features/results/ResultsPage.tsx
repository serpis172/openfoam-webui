import { ForcesCard } from '@/features/simulation/ForcesCard'
import { ResultsControls } from './ResultsControls'
import { ResultsExport } from './ResultsExport'
import { RunCompare } from './RunCompare'
import { useParams } from 'react-router-dom'
import { useI18n } from '@/i18n'

/** Il viewer 3D e' il viewport centrale; qui i controlli (ROADMAP 4). */
export function ResultsPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const id = projectId
  const { t } = useI18n()
  return (
    <div className="p-4 space-y-4">
      <div>
        <h2 className="text-xl font-bold">{t('Risultati')}</h2>
        <p className="text-sm text-muted-foreground">{t('Campi, piani di taglio, linee di flusso e isosuperfici calcolati sul server.')}</p>
      </div>
      <ForcesCard projectId={id} />
      <RunCompare caseId={id} />
      <ResultsControls caseId={id} />
      <ResultsExport projectId={id} />
    </div>
  )
}
