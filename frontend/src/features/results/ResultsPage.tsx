import React from 'react'
import { ResultsViewer } from './ResultsViewer'
import { ResultsControls } from './ResultsControls'
import { ResultsExport } from './ResultsExport'
import { useProjectStore } from '@/stores/projectStore'

export function ResultsPage() {
  const { currentProject } = useProjectStore()

  return (
    <div className="p-6 space-y-6">
      <div>
        <h2 className="text-2xl font-bold mb-2">Risultati</h2>
        <p className="text-muted-foreground">
          Visualizza e analizza i risultati della simulazione
        </p>
      </div>

      {/* min-w-0 sui figli della grid: senza, un contenuto non comprimibile
          (la barra del viewer) allargava la colonna e i testi del pannello
          destro uscivano dalla pagina. */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-4">
        <div className="min-w-0 xl:col-span-3">
          <ResultsViewer projectId={currentProject?.id || ''} />
        </div>

        <div className="min-w-0 space-y-6">
          <ResultsControls />
          <ResultsExport projectId={currentProject?.id || ''} />
        </div>
      </div>
    </div>
  )
}