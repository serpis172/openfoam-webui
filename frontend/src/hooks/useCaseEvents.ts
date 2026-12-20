import { useEffect, useRef, useState } from 'react'
import type { Residuals } from '@/types/run'
import { useI18n } from '@/i18n'

const MAX_LINES = 600
const MAX_POINTS = 20000

// Codici con cui il backend chiude la socket (vedi backend/app/routers/jobs.py):
// 4401 API key errata, 4404 caso inesistente. Ritentare non puo' funzionare,
// quindi la riconnessione si ferma e il motivo arriva alla UI invece di un
// loop infinito di tentativi.
const FATAL_KEYS: Record<number, string> = {
  4401: 'Eventi live disattivati: sessione mancante o non valida.',
  4404: 'Eventi live disattivati: caso non trovato.',
}

interface WsMessage {
  type?: string
  residuals?: Residuals
  logs?: { tail?: string[] }[]
  lines?: string[]
  values?: Record<string, number[]>
  state?: string
  step?: string
}

export interface CaseEvents {
  /** true se la WebSocket e' connessa: la UI puo' ridurre il polling */
  connected: boolean
  residuals: Residuals
  lines: string[]
  step: string | null
  /** ultimo evento "done"/"mesh" ricevuto (utile per aggiornare le query) */
  lastEvent: { type: string; at: number } | null
  /** Motivo per cui non si ritenta piu' la connessione (null = nessun errore). */
  error: string | null
}

/** Sottoscrive gli eventi live del caso (log, residui, step) via WebSocket
 * (ROADMAP 2.2). Si riconnette con backoff esponenziale; l'autenticazione
 * e' il cookie di sessione (nessuna chiave API nel bundle JS). */
export function useCaseEvents(caseId: string | undefined): CaseEvents {
  const { t } = useI18n()
  const [state, setState] = useState<CaseEvents>({
    connected: false, residuals: {}, lines: [], step: null, lastEvent: null, error: null,
  })
  const attempts = useRef(0)

  useEffect(() => {
    if (!caseId) return
    let ws: WebSocket | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let closed = false

    setState({ connected: false, residuals: {}, lines: [], step: null, lastEvent: null, error: null })

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
      ws = new WebSocket(`${proto}://${window.location.host}/api/jobs/case/${caseId}/ws`)

      ws.onopen = () => {
        attempts.current = 0
        // L'autenticazione e' il cookie di sessione HttpOnly, inviato dal
        // browser anche sulla WebSocket stessa-origine.
        setState((s) => ({ ...s, connected: true }))
      }

      ws.onmessage = (ev) => {
        let msg: WsMessage
        try { msg = JSON.parse(ev.data) as WsMessage } catch { return }
        // Heartbeat applicativo: il pong parte fuori dall'updater di setState
        // (in StrictMode l'updater gira due volte e il pong veniva inviato
        // due volte).
        if (msg.type === 'ping') {
          ws?.send(JSON.stringify({ type: 'pong' }))
          return
        }
        setState((s) => {
          switch (msg.type) {
            case 'snapshot':
              return {
                ...s,
                residuals: msg.residuals ?? {},
                lines: (msg.logs ?? []).flatMap((l) => l.tail ?? []).slice(-MAX_LINES),
              }
            case 'log':
              return { ...s, lines: [...s.lines, ...(msg.lines ?? [])].slice(-MAX_LINES) }
            case 'residuals': {
              const next = { ...s.residuals }
              for (const [field, values] of Object.entries<number[]>(msg.values ?? {})) {
                next[field] = [...(next[field] ?? []), ...values].slice(-MAX_POINTS)
              }
              return { ...s, residuals: next }
            }
            case 'step':
              return { ...s, step: msg.state === 'started' ? (msg.step ?? null) : s.step }
            case 'done':
            case 'mesh':
              return { ...s, lastEvent: { type: msg.type, at: Date.now() } }
            default:
              return s
          }
        })
      }

      ws.onclose = (ev) => {
        const fatalKey = FATAL_KEYS[ev.code]
        const fatal = fatalKey ? t(fatalKey) : undefined
        setState((s) => ({ ...s, connected: false, error: fatal ?? s.error }))
        if (closed || fatal) {
          closed = true
          return
        }
        attempts.current += 1
        timer = setTimeout(connect, Math.min(15000, 500 * 2 ** attempts.current))
      }
      ws.onerror = () => ws?.close()
    }

    connect()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      ws?.close()
    }
  }, [caseId, t])

  return state
}
