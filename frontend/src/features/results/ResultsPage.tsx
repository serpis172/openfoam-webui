import { ForcesCard } from '@/features/simulation/ForcesCard'
import { ResultsControls } from './ResultsControls'
import { ResultsExport } from './ResultsExport'
import { useParams } from 'react-router-dom'

/** Il viewer 3D e' il viewport centrale; qui i controlli (ROADMAP 4). */
export function ResultsPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const id = projectId
  return (
    <div className="p-4 space-y-4">
      <div>
        <h2 className="text-xl font-bold">Risultati</h2>
        <p className="text-sm text-muted-foreground">Campi, piani di taglio, linee di flusso e isosuperfici calcolati sul server.</p>
      </div>
      <ForcesCard projectId={id} />
      <ResultsControls caseId={id} />
      <ResultsExport projectId={id} />
    </div>
  )
}
