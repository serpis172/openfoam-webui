import React, { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { VtkViewer } from '@/components/viewport/VtkViewer'
import { VolumeViewer } from '@/components/viewport/VolumeViewer'

interface ResultsViewerProps {
  projectId: string
}

type ViewerMode = 'surface' | 'volume' | 'trame'

const MODES: { id: ViewerMode; label: string; hint: string }[] = [
  {
    id: 'surface',
    label: 'Superfici (patch)',
    hint: 'Campi sulle patch di bordo: .vtp scritti da foamToVTK',
  },
  {
    id: 'volume',
    label: 'Volume',
    hint: 'Campo interno .vtu: sezioni, iso-superfici, linee di flusso',
  },
  {
    id: 'trame',
    label: 'Trame',
    hint: 'Viewer PyVista/Trame affiancato, con lo stesso volume casi in sola lettura',
  },
]

export function ResultsViewer({ projectId }: ResultsViewerProps) {
  const [mode, setMode] = useState<ViewerMode>('surface')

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

  return (
    <Card>
      <CardContent className="p-4 space-y-4">
        {/* Il selettore resta dentro la card e non nella toolbar del viewer:
            cambiare vista e' una scelta di pagina, non un'opzione di scena. */}
        <div className="flex flex-wrap items-center gap-2">
          {MODES.map(option => (
            <button
              key={option.id}
              type="button"
              title={option.hint}
              onClick={() => setMode(option.id)}
              className={
                mode === option.id
                  ? 'text-xs px-2.5 py-1.5 rounded-lg bg-primary text-primary-foreground'
                  : 'text-xs px-2.5 py-1.5 rounded-lg border hover:bg-muted'
              }
            >
              {option.label}
            </button>
          ))}

          {mode === 'trame' && (
            <a
              href={viewerUrl}
              target="_blank"
              rel="noreferrer"
              className="ml-auto flex items-center gap-1.5 text-xs bg-slate-900 text-white px-2.5 py-1.5 rounded-lg hover:bg-slate-800"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Schermo intero
            </a>
          )}
        </div>

        {mode === 'surface' && <VtkViewer projectId={projectId} />}
        {mode === 'volume' && <VolumeViewer projectId={projectId} />}
        {mode === 'trame' && (
          <iframe
            src={viewerUrl}
            className="w-full h-[600px] border-0 rounded-lg"
            title="Results Viewer"
            allow="fullscreen"
          />
        )}
      </CardContent>
    </Card>
  )
}
