import React, { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { VtkViewer } from '@/components/viewport/VtkViewer'

interface ResultsViewerProps {
  projectId: string
}

type ViewerMode = 'native' | 'trame'

export function ResultsViewer({ projectId }: ResultsViewerProps) {
  const [mode, setMode] = useState<ViewerMode>('native')

  if (!projectId) {
    return (
      <Card>
        <CardContent className="p-0">
          <EmptyState
            title="Nessun progetto selezionato"
            description="Seleziona un progetto per vedere i risultati."
            className="h-[600px]"
          />
        </CardContent>
      </Card>
    )
  }

  // "case_id" deve combaciare esattamente col nome dello stato reattivo
  // in viz/trame_app.py (server.state.case_id): trame_client fa il merge
  // automatico dei query param nello stato iniziale.
  //
  // VITE_VIZ_URL permette di servire il viewer da un host/porta diversi
  // (reverse proxy, deploy remoto). Il fallback usa lo stesso protocollo
  // della pagina: un iframe http dentro una pagina https verrebbe
  // bloccato dai browser come mixed content.
  const configuredVizUrl = (import.meta.env.VITE_VIZ_URL as string | undefined)
    ?.trim()
    .replace(/\/$/, '') || undefined
  const viewerUrl = `${configuredVizUrl ?? `${window.location.protocol}//${window.location.hostname}:8081`}/?case_id=${encodeURIComponent(projectId)}`

  if (mode === 'native') {
    return (
      <Card>
        <CardContent className="p-4 space-y-4">
          <div className="flex items-center gap-2">
            <button
              className="text-xs px-2.5 py-1.5 rounded-lg bg-primary text-primary-foreground"
              onClick={() => setMode('native')}
            >
              Viewer nativo
            </button>
            <button
              className="text-xs px-2.5 py-1.5 rounded-lg border hover:bg-muted"
              onClick={() => setMode('trame')}
            >
              Trame (volume)
            </button>
          </div>

          <VtkViewer projectId={projectId} />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardContent className="p-0 relative">
        <div className="absolute top-3 left-3 z-10 flex items-center gap-2">
          <button
            className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-900/80 text-white hover:bg-slate-900"
            onClick={() => setMode('native')}
          >
            Viewer nativo
          </button>
          <button className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-900 text-white">
            Trame (volume)
          </button>
        </div>
        <a
          href={viewerUrl}
          target="_blank"
          rel="noreferrer"
          className="absolute top-3 right-3 z-10 flex items-center gap-1.5 text-xs bg-slate-900/80 text-white px-2.5 py-1.5 rounded-lg hover:bg-slate-900"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Schermo intero
        </a>
        <iframe
          src={viewerUrl}
          className="w-full h-[600px] border-0"
          title="Results Viewer"
          allow="fullscreen"
        />
      </CardContent>
    </Card>
  )
}
