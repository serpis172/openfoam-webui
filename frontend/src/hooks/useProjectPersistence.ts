import { useEffect, useRef, useState } from 'react'
import { apiClient } from '@/api/client'
import { useWizardStore, type PersistedState } from '@/stores/wizardStore'

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'
const FILE = 'ui_state.json'
const DEBOUNCE_MS = 1200

/** Carica lo stato UI del progetto dal server all'apertura e lo salva
 * (debounce) a ogni modifica. Il file ui_state.json sta accanto a
 * config.json: config.json e' il formato per OpenFOAM (lossy rispetto alla
 * UI), ui_state.json e' lo stato esatto della UI. */
export function useProjectPersistence(projectId: string | undefined) {
  const [status, setStatus] = useState<SaveStatus>('idle')
  const hydrated = useWizardStore((s) => s.hydrated)
  const revision = useWizardStore((s) => s.revision)
  const lastSaved = useRef(0)

  // caricamento
  useEffect(() => {
    if (!projectId) return
    const { reset, hydrate, setGeometryFileName } = useWizardStore.getState()
    reset()
    let cancelled = false
    ;(async () => {
      let state: PersistedState | null = null
      try {
        const res = await apiClient.get<{ content: string }>(`/files/${projectId}/text/${FILE}`)
        state = JSON.parse(res.data.content)
      } catch {
        state = null // progetto nuovo o file assente: default
      }
      if (cancelled) return
      hydrate(state)
      if (!state?.geometryFileName) {
        // nessuno stato salvato: se c'e' un STL gia' caricato lo si riconosce
        try {
          const res = await apiClient.get<{ files: { path: string }[] }>(`/files/${projectId}/list`, {
            params: { prefix: 'constant/triSurface' },
          })
          const stl = res.data.files?.find((f) => f.path.toLowerCase().endsWith('.stl'))
          if (stl && !cancelled) setGeometryFileName(stl.path.split('/').pop()!)
        } catch { /* nessuna geometria */ }
      }
      lastSaved.current = useWizardStore.getState().revision
    })()
    return () => { cancelled = true }
  }, [projectId])

  // salvataggio debounced
  useEffect(() => {
    if (!projectId || !hydrated || revision === lastSaved.current) return
    const timer = setTimeout(async () => {
      const s = useWizardStore.getState()
      const payload: PersistedState = {
        version: 1,
        geometryFileName: s.geometryFileName,
        meshSettings: s.meshSettings,
        physicsConfig: s.physicsConfig,
        boundaryConditions: s.boundaryConditions,
        runSettings: s.runSettings,
      }
      setStatus('saving')
      try {
        await apiClient.put(`/files/${projectId}/text/${FILE}`, { content: JSON.stringify(payload, null, 2) })
        lastSaved.current = s.revision
        setStatus('saved')
      } catch {
        setStatus('error')
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [projectId, hydrated, revision])

  return status
}
