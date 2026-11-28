import { useEffect, useMemo, useState } from 'react'
import { openCaseStream, type LiveLogFile } from '@/api/live'
import type { Residuals } from '@/types/run'

export interface CaseStreamState {
  logs: LiveLogFile[]
  residuals: Residuals
  connected: boolean
  error: string | null
}

/**
 * Log e residui del caso in tempo reale.
 *
 * Tiene per nome file (un log sostituisce il precedente, non si accumula) e
 * chiude il socket allo smontaggio o al cambio di caso: senza cleanup, ogni
 * navigazione lascerebbe una connessione aperta sul server.
 */
export function useCaseStream(caseId?: string): CaseStreamState {
  const [logs, setLogs] = useState<Record<string, LiveLogFile>>({})
  const [residuals, setResiduals] = useState<Residuals>({})
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!caseId) {
      setLogs({})
      setResiduals({})
      setConnected(false)
      return
    }

    // Cambio caso: niente righe del caso precedente nel pannello.
    setLogs({})
    setResiduals({})
    setError(null)

    return openCaseStream(caseId, {
      onSnapshot: snapshot => {
        if (snapshot.logs.length > 0) {
          setLogs(previous => {
            const next = { ...previous }
            for (const log of snapshot.logs) {
              next[log.name] = log
            }
            return next
          })
        }

        if (snapshot.residuals && Object.keys(snapshot.residuals).length > 0) {
          setResiduals(snapshot.residuals)
        }
      },
      onStatus: setConnected,
      onError: detail => setError(detail),
    })
  }, [caseId])

  const logList = useMemo(
    () => Object.values(logs).sort((a, b) => a.name.localeCompare(b.name)),
    [logs],
  )

  return { logs: logList, residuals, connected, error }
}
