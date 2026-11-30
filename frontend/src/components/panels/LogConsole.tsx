import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, Pause, Play } from 'lucide-react'
import { cn } from '@/lib/utils'

interface LogFile {
  name: string
  size: number
  tail?: string[]
}

interface LogConsoleProps {
  logs: LogFile[]
}

/** Riga che merita di essere letta: OpenFOAM segnala gli errori cosi'. */
const ERROR_LINE = /\b(fatal error|FOAM FATAL|error:|Error in|segmentation fault)\b/i
const WARNING_LINE = /\b(warning|warning:)\b/i

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Log del caso, un tab per file.
 *
 * Prima erano tutti i file uno sotto l'altro: con sei step (blockMesh,
 * snappyHexMesh, checkMesh, solver, foamToVTK...) l'utente vedeva solo la
 * coda dell'ultimo. Un tab per `log.<step>` e' come si legge un caso
 * OpenFOAM da terminale, e permette di confrontare due step senza
 * scaricare nulla.
 *
 * `tail` arriva dal WebSocket (80 righe di default) o dal polling HTTP; il
 * pannello tiene l'ultimo file selezionato anche quando i log arrivano in
 * ordine diverso.
 */
export function LogConsole({ logs }: LogConsoleProps) {
  const consoleRef = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [follow, setFollow] = useState(true)
  const [copied, setCopied] = useState(false)

  const ordered = useMemo(
    () => [...logs].sort((a, b) => a.name.localeCompare(b.name)),
    [logs],
  )

  const active = ordered.find(log => log.name === selected) ?? ordered[0]

  useEffect(() => {
    if (!follow || !consoleRef.current) return
    consoleRef.current.scrollTop = consoleRef.current.scrollHeight
  }, [active, follow])

  const copy = async () => {
    if (!active) return
    try {
      await navigator.clipboard.writeText((active.tail ?? []).join('\n'))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard negato dal browser (contesto non sicuro): nessun errore da
      // mostrare, il testo resta selezionabile a mano.
    }
  }

  if (ordered.length === 0) {
    return (
      <div className="h-64 flex items-center justify-center rounded-lg bg-slate-900 text-sm text-muted-foreground">
        Nessun log disponibile
      </div>
    )
  }

  return (
    <div className="rounded-lg overflow-hidden border border-slate-800 bg-slate-900">
      <div className="flex items-stretch gap-1 overflow-x-auto border-b border-slate-800">
        {ordered.map(log => {
          const isActive = active?.name === log.name
          const errors = (log.tail ?? []).filter(line => ERROR_LINE.test(line)).length

          return (
            <button
              key={log.name}
              type="button"
              onClick={() => setSelected(log.name)}
              title={`${log.name} · ${formatSize(log.size)}`}
              className={cn(
                'flex items-center gap-1.5 whitespace-nowrap px-3 py-2 text-xs font-mono border-b-2 transition-colors',
                isActive
                  ? 'border-primary text-white bg-slate-800/60'
                  : 'border-transparent text-slate-400 hover:text-slate-200',
              )}
            >
              {log.name.replace(/^log\./, '')}
              <span className="text-[10px] text-slate-500">{formatSize(log.size)}</span>
              {errors > 0 && (
                <span
                  className="h-1.5 w-1.5 rounded-full bg-red-500"
                  title={`${errors} righe di errore nella coda`}
                />
              )}
            </button>
          )
        })}

        <div className="ml-auto flex items-center gap-1 pr-1">
          <button
            type="button"
            onClick={() => setFollow(value => !value)}
            title={follow ? 'Segui le nuove righe' : 'Scorrimento manuale'}
            className="p-1.5 text-slate-400 hover:text-white"
          >
            {follow ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => void copy()}
            title="Copia la coda visibile"
            className="p-1.5 text-slate-400 hover:text-white"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      <div
        ref={consoleRef}
        className="h-56 overflow-y-auto p-4 font-mono text-xs space-y-0.5"
        onWheel={() => follow && setFollow(false)}
      >
        {(active?.tail ?? []).length === 0 ? (
          <p className="text-muted-foreground">File vuoto</p>
        ) : (
          // break-words, non break-all: le righe OpenFOAM sono indentate e
          // piene di numeri; spezzarle a meta' parola le rende illeggibili.
          active?.tail?.map((line, index) => (
            <pre
              key={index}
              className={cn(
                'whitespace-pre-wrap break-words',
                ERROR_LINE.test(line)
                  ? 'text-red-400'
                  : WARNING_LINE.test(line)
                    ? 'text-amber-300'
                    : 'text-green-400/90',
              )}
            >
              {line}
            </pre>
          ))
        )}
      </div>
    </div>
  )
}
