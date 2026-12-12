import { useEffect, useRef, useState } from 'react'
import { apiClient } from '@/api/client'
import { useWizardStore, type PersistedState } from '@/stores/wizardStore'
import { defaultBoundaryConditions } from '@/lib/availablePatches'

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'
const FILE = 'ui_state.json'
const DEBOUNCE_MS = 1200

function payloadOf(): PersistedState {
  const s = useWizardStore.getState()
  return {
    version: 1,
    geometryFileName: s.geometryFileName,
    meshSettings: s.meshSettings,
    physicsConfig: s.physicsConfig,
    boundaryConditions: s.boundaryConditions,
    runSettings: s.runSettings,
    functionObjects: s.functionObjects,
  }
}

/** Carica lo stato UI del progetto dal server all'apertura e lo salva
 * (debounce) a ogni modifica. Il file ui_state.json sta accanto a
 * config.json: config.json e' il formato per OpenFOAM (lossy rispetto alla
 * UI), ui_state.json e' lo stato esatto della UI. */
export function useProjectPersistence(projectId: string | undefined) {
  const [status, setStatus] = useState<SaveStatus>('idle')
  const hydrated = useWizardStore((s) => s.hydrated)
  const revision = useWizardStore((s) => s.revision)
  const lastSaved = useRef(0)
  // progetto con modifiche non ancora scritte: serve per il flush al cambio
  // pagina/progetto, dove il timer del debounce verrebbe solo cancellato
  const dirtyFor = useRef<string | null>(null)
  const mounted = useRef(true)

  const persist = async (id: string) => {
    // lo stato si legge adesso, non quando e' stato programmato il salvataggio:
    // cosi' il flush prende l'ultima modifica anche se il debounce non e'
    // ancora scattato
    const s = useWizardStore.getState()
    const revisionAtSave = s.revision
    if (!s.hydrated || revisionAtSave === lastSaved.current) {
      dirtyFor.current = null
      return
    }
    const payload = payloadOf()
    dirtyFor.current = null
    if (mounted.current) setStatus('saving')
    try {
      await apiClient.put(`/files/${id}/text/${FILE}`, { content: JSON.stringify(payload, null, 2) })
      lastSaved.current = revisionAtSave
      if (mounted.current) setStatus('saved')
    } catch {
      // rete caduta o caso bloccato da un job in corso (409): lo stato resta
      // nello store e il prossimo tentativo lo risalva
      dirtyFor.current = id
      if (mounted.current) setStatus('error')
    }
  }

  // caricamento
  useEffect(() => {
    if (!projectId) return
    // il progetto sta cambiando: prima di reset()/hydrate() scrivi le
    // modifiche pendenti di quello precedente, che altrimenti andrebbero perse
    const previous = dirtyFor.current
    if (previous && previous !== projectId) void persist(previous)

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
          if (stl && !cancelled) {
            const name = stl.path.split('/').pop()!
            setGeometryFileName(name)
            // P0-1: se non c'erano BC salvate, applica i default ora che
            // conosciamo il nome dell'STL (serve per aggiungere il patch
            // della geometria come parete).
            const s = useWizardStore.getState()
            if (!s.boundaryConditions || s.boundaryConditions.length === 0) {
              useWizardStore.getState().setBoundaryConditions(
                defaultBoundaryConditions(s.meshSettings, name)
              )
            }
          }
        } catch { /* nessuna geometria */ }
      }
      lastSaved.current = useWizardStore.getState().revision
    })()
    return () => { cancelled = true }
  }, [projectId])

  // salvataggio debounced
  useEffect(() => {
    if (!projectId || !hydrated || revision === lastSaved.current) return
    dirtyFor.current = projectId
    const timer = setTimeout(() => { void persist(projectId) }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [projectId, hydrated, revision])

  // smontaggio (cambio passo, ritorno alla dashboard): il timeout pendente
  // verrebbe solo cancellato e le ultime modifiche perse
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (dirtyFor.current) void persist(dirtyFor.current)
    }
  }, [])

  return status
}
