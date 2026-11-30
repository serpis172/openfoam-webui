import React, { Suspense, lazy, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Terminal, BarChart3, AlertCircle, FileText, Download } from 'lucide-react'
import { LogConsole } from './LogConsole'
import { useCaseStream } from '@/hooks/useCaseStream'
import { runsApi } from '@/api/runs'
import { filesApi } from '@/api/files'
import { downloadBlob } from '@/api/client'
import { cn } from '@/lib/utils'

// Il grafico dei residui pesa ~1 MB: si carica solo aprendo il tab.
const ResidualsChart = lazy(() =>
  import('@/components/charts/ResidualsChart').then(module => ({
    default: module.ResidualsChart,
  })),
)

interface BottomPanelProps {
  projectId: string
}

const tabs = [
  { id: 'logs', icon: Terminal, label: 'Logs' },
  { id: 'residuals', icon: BarChart3, label: 'Residui' },
  { id: 'errors', icon: AlertCircle, label: 'Errori' },
  { id: 'files', icon: FileText, label: 'File' },
] as const

type TabId = (typeof tabs)[number]['id']

/** Riga che OpenFOAM usa per un errore bloccante. */
const ERROR_LINE = /\b(fatal error|FOAM FATAL|error:|Error in|segmentation fault)\b/i

/**
 * Pannello inferiore del workspace.
 *
 * Le quattro schede erano segnaposto ("Nessun log disponibile") anche con una
 * simulazione in corso: la pagina Runs aveva gia' tutto il necessario, qui
 * mancava il collegamento. Ora riusa le stesse fonti - WebSocket live con
 * fallback HTTP, come RunMonitoring - cosi' il workspace mostra lo stato del
 * caso senza cambiare pagina.
 */
export function BottomPanel({ projectId }: BottomPanelProps) {
  const [activeTab, setActiveTab] = useState<TabId>('logs')
  const live = useCaseStream(projectId || undefined)

  const { data: logs } = useQuery({
    queryKey: ['logs', projectId],
    queryFn: () => runsApi.logs(projectId),
    enabled: !!projectId,
    refetchInterval: live.connected ? false : 4000,
  })

  const { data: residuals } = useQuery({
    queryKey: ['residuals', projectId],
    queryFn: () => runsApi.residuals(projectId),
    enabled: !!projectId && activeTab === 'residuals',
    refetchInterval: live.connected ? false : 4000,
  })

  const { data: files } = useQuery({
    queryKey: ['files', projectId],
    queryFn: () => filesApi.list(projectId),
    enabled: !!projectId && activeTab === 'files',
    refetchInterval: 15000,
  })

  // Tipo esplicito: `runsApi.logs` restituisce `any[]` (il payload HTTP e'
  // generico) e senza annotazione le righe dei log diventano `any` a valle.
  const liveLogs: { name: string; size: number; tail: string[] }[] =
    live.logs.length > 0
      ? live.logs.map(log => ({ name: log.name, size: log.size, tail: log.tail }))
      : (logs?.logs ?? []).map((log: any) => ({
          name: String(log?.name ?? 'log'),
          size: Number(log?.size ?? 0),
          tail: (log?.tail ?? []) as string[],
        }))

  const liveResiduals = Object.keys(live.residuals).length > 0
    ? live.residuals
    : residuals?.residuals || {}

  // Gli errori non sono un file separato: sono righe dentro i log degli step.
  // Filtrare la stessa coda che si vede nel tab Logs evita di inventare una
  // fonte che OpenFOAM non produce.
  const errors = useMemo(() => {
    return liveLogs
      .flatMap(log =>
        (log.tail ?? [])
          .filter(line => ERROR_LINE.test(line))
          .map(line => ({ file: log.name, line })),
      )
      .slice(-200)
  }, [liveLogs])

  return (
    <div className="h-64 border-t bg-card flex flex-col">
      <div className="flex items-center border-b">
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              'flex items-center gap-2 px-4 py-2 text-sm border-b-2 transition-colors',
              activeTab === tab.id
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            <tab.icon className="w-4 h-4" />
            {tab.label}
            {tab.id === 'errors' && errors.length > 0 && (
              <span className="rounded-full bg-red-500/15 text-red-600 text-[10px] px-1.5">
                {errors.length}
              </span>
            )}
          </button>
        ))}
        <span
          className={cn(
            'ml-auto mr-3 text-[10px] px-1.5 py-0.5 rounded',
            live.connected ? 'bg-emerald-500/15 text-emerald-600' : 'bg-muted text-muted-foreground',
          )}
        >
          {live.connected ? 'live' : 'polling'}
        </span>
      </div>

      <div className="flex-1 overflow-auto p-3">
        {activeTab === 'logs' && <LogConsole logs={liveLogs} />}

        {activeTab === 'residuals' && (
          <div className="h-full min-h-[180px]">
            <Suspense
              fallback={<p className="text-sm text-muted-foreground">Caricamento grafico…</p>}
            >
              <ResidualsChart residuals={liveResiduals} />
            </Suspense>
          </div>
        )}

        {activeTab === 'errors' && (
          errors.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nessun errore nelle code dei log. Un caso che non parte scrive qui la riga
              <span className="font-mono"> FOAM FATAL ERROR</span> con il motivo.
            </p>
          ) : (
            <div className="space-y-1 font-mono text-xs">
              {errors.map((error, index) => (
                <div key={index} className="flex gap-2">
                  <span className="text-muted-foreground shrink-0">{error.file}</span>
                  <pre className="text-red-600 whitespace-pre-wrap break-words">{error.line}</pre>
                </div>
              ))}
            </div>
          )
        )}

        {activeTab === 'files' && (
          <div className="space-y-1 text-sm">
            {(files?.files ?? []).length === 0 ? (
              <p className="text-muted-foreground">Nessun file nel caso.</p>
            ) : (
              files?.files.map(file => (
                <div key={file.path} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void downloadBlob(
                        `/files/${projectId}/download/${file.path
                          .split('/')
                          .map(encodeURIComponent)
                          .join('/')}`,
                        file.path.split('/').pop() ?? 'file',
                      )
                    }
                    className="text-muted-foreground hover:text-foreground shrink-0"
                    title="Scarica"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono text-xs">{file.path}</span>
                  <span className="text-[10px] text-muted-foreground ml-auto">
                    {(file.size / 1024).toFixed(1)} KB
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  )
}
