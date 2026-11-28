import type { Residuals } from '@/types/run'

export interface LiveLogFile {
  name: string
  size: number
  tail: string[]
}

export interface LiveSnapshot {
  logs: LiveLogFile[]
  log_names: string[]
  residuals: Residuals
  last_job_id?: string
  server_time: string
}

export interface LiveHandlers {
  onSnapshot: (snapshot: LiveSnapshot) => void
  onStatus?: (connected: boolean) => void
  onError?: (detail: string) => void
}

/**
 * Apre il WebSocket `/api/live/case/{id}` con riconnessione automatica.
 *
 * Differenza col polling che sostituisce: il server manda solo i log
 * cambiati (tail confrontata lato server) e i residui appena aggiornati,
 * una volta al secondo. Il client non deve piu' chiedere niente.
 *
 * Riconnessione con backoff (1s, 2s, 5s, poi 10s): se il backend si riavvia
 * la UI torna live da sola, senza refresh manuale. 4401 (sessione scaduta) e
 * 4404 (caso inesistente) non vengono ritentati: li' riprovare all'infinito
 * sarebbe solo rumore.
 */
export function openCaseStream(caseId: string, handlers: LiveHandlers): () => void {
  let socket: WebSocket | null = null
  let stopped = false
  let attempts = 0
  let retryTimer: number | undefined
  let heartbeat: number | undefined

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const url = `${protocol}//${window.location.host}/api/live/case/${encodeURIComponent(caseId)}`

  const stopHeartbeat = () => {
    if (heartbeat !== undefined) {
      window.clearInterval(heartbeat)
      heartbeat = undefined
    }
  }

  const scheduleReconnect = () => {
    if (stopped) return
    const delays = [1000, 2000, 5000, 10000]
    const delay = delays[Math.min(attempts, delays.length - 1)]
    attempts += 1
    retryTimer = window.setTimeout(connect, delay)
  }

  const connect = () => {
    if (stopped) return

    socket = new WebSocket(url)

    socket.onopen = () => {
      attempts = 0
      handlers.onStatus?.(true)
      // Ping applicativo: alcuni proxy chiudono socket inattivi dopo ~30s.
      // Il server risponde "pong" e capisce che il client e' vivo.
      heartbeat = window.setInterval(() => {
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping' }))
        }
      }, 25000)
    }

    socket.onmessage = event => {
      let message: any
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }

      if (message?.type === 'snapshot') {
        handlers.onSnapshot(message as LiveSnapshot)
        return
      }

      if (message?.type === 'error') {
        handlers.onError?.(message.detail ?? 'Errore dello stream')
        if (message.code === 401) {
          window.dispatchEvent(new CustomEvent('auth:unauthorized'))
        }
      }
    }

    socket.onclose = event => {
      stopHeartbeat()
      handlers.onStatus?.(false)
      socket = null

      if (stopped || event.code === 4401 || event.code === 4404) {
        return
      }

      scheduleReconnect()
    }

    socket.onerror = () => {
      // onclose segue sempre: la riconnessione la gestisce lui.
      socket?.close()
    }
  }

  connect()

  return () => {
    stopped = true
    window.clearTimeout(retryTimer)
    stopHeartbeat()
    socket?.close()
  }
}
