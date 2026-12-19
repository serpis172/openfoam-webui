import { useEffect, useRef, useState } from 'react'
import { apiClient, formatApiError } from '@/api/client'
import { useWizardStore, type PersistedState } from '@/stores/wizardStore'
import { defaultBoundaryConditions } from '@/lib/availablePatches'

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'
const FILE = 'ui_state.json'
const DEBOUNCE_MS = 1200
const RETRY_BASE_MS = 1500
const RETRY_MAX_MS = 10000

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

function statusOf(err: unknown): number | undefined {
  const e = err as { status?: number; response?: { status?: number } }
  return e?.status ?? e?.response?.status
}

/** Carica lo stato UI del progetto dal server all'apertura e lo salva
 * (debounce) a ogni modifica. Il file ui_state.json sta accanto a
 * config.json: config.json e' il formato per OpenFOAM (lossy rispetto alla
 * UI), ui_state.json e' lo stato esatto della UI.
 *
 * B1/B2: un 404 significa progetto nuovo (default); un errore reale (500,
 * rete, JSON rotto) mette lo store in stato errore e NON idrata ne'
 * sovrascrive. I salvataggi falliti riprovano con backoff e c'e' un flush
 * keepalive su pagehide/visibilitychange.
 */
export function useProjectPersistence(projectId: string | undefined) {
  const [status, setStatus] = useState<SaveStatus>('idle')
  const hydrated = useWizardStore((s) => s.hydrated)
  const revision = useWizardStore((s) => s.revision)
  const reloadNonce = useWizardStore((s) => s.reloadNonce)
  const saveNonce = useWizardStore((s) => s.saveNonce)
  const lastSaved = useRef(0)
  // progetto con modifiche non ancora scritte: serve per il flush al cambio
  // pagina/progetto, dove il timer del debounce verrebbe solo cancellato
  const dirtyFor = useRef<string | null>(null)
  const mounted = useRef(true)
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const retryAttempts = useRef(0)
  const hydratedProject = useRef<string | null>(null)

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
      retryAttempts.current = 0
      if (retryTimer.current) clearTimeout(retryTimer.current)
      if (mounted.current) setStatus('saved')
    } catch {
      // rete caduta o caso bloccato da un job in corso (409): lo stato resta
      // nello store e il prossimo tentativo lo risalva
      dirtyFor.current = id
      if (mounted.current) setStatus('error')
      // retry con backoff esponenziale finche' lo store resta dirty
      const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** retryAttempts.current)
      retryAttempts.current += 1
      if (retryTimer.current) clearTimeout(retryTimer.current)
      retryTimer.current = setTimeout(() => {
        if (mounted.current && dirtyFor.current === id) void persist(id)
      }, delay)
    }
  }

  // caricamento
  useEffect(() => {
    if (!projectId) return
    // il progetto sta cambiando: prima di reset()/hydrate() scrivi le
    // modifiche pendenti di quello precedente, che altrimenti andrebbero perse
    const previous = dirtyFor.current
    if (previous && previous !== projectId) void persist(previous)

    const { reset, hydrate, setGeometryFileName, setLoadStatus } = useWizardStore.getState()
    if (hydratedProject.current !== projectId) {
      reset()
      hydratedProject.current = projectId
    }
    setLoadStatus('loading')
    let cancelled = false
    ;(async () => {
      let state: PersistedState | null = null
      try {
        const res = await apiClient.get<{ content: string }>(`/files/${projectId}/text/${FILE}`)
        const parsed = JSON.parse(res.data.content)
        state = parsed && typeof parsed === 'object' ? parsed : null
      } catch (err) {
        if (cancelled) return
        if (statusOf(err) === 404) {
          state = null // progetto nuovo: default
        } else {
          // errore reale: niente hydrate, niente autosave sopra il file
          setLoadStatus('error', formatApiError(err))
          return
        }
      }
      if (cancelled) return
      // Elenco STL del caso: serve a riconoscere una geometria gia' caricata e
      // a scartare un nome salvato che non esiste sul server (upload mai
      // completato, file cancellato): chiederlo al viewport dava 404.
      let stlNames: string[] | null = null
      try {
        const res = await apiClient.get<{ files: { path: string }[] }>(`/files/${projectId}/list`, {
          params: { prefix: 'constant/triSurface' },
        })
        stlNames = (res.data.files ?? [])
          .map((f) => f.path.split('/').pop()!)
          .filter((name) => name.toLowerCase().endsWith('.stl'))
      } catch { /* elenco non disponibile: si usa lo stato salvato */ }
      if (cancelled) return
      const savedName = state?.geometryFileName ?? null
      if (state && savedName && stlNames && !stlNames.includes(savedName)) {
        state = { ...state, geometryFileName: null }
      }
      hydrate(state)
      if (!useWizardStore.getState().geometryFileName && stlNames && stlNames.length > 0) {
        const name = stlNames[0]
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
      lastSaved.current = useWizardStore.getState().revision
    })()
    return () => { cancelled = true }
  }, [projectId, reloadNonce])

  // salvataggio debounced
  useEffect(() => {
    if (!projectId || !hydrated || revision === lastSaved.current) return
    dirtyFor.current = projectId
    const timer = setTimeout(() => { void persist(projectId) }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [projectId, hydrated, revision])

  // salvataggio manuale (pulsante Riprova)
  useEffect(() => {
    if (!projectId || !hydrated || saveNonce === 0) return
    dirtyFor.current = projectId
    if (retryTimer.current) clearTimeout(retryTimer.current)
    void persist(projectId)
  }, [projectId, hydrated, saveNonce])

  // flush su chiusura pagina / scheda nascosta con keepalive (B2)
  useEffect(() => {
    if (!projectId) return
    const flush = () => {
      const id = dirtyFor.current
      if (!id || typeof fetch !== 'function') return
      const payload = payloadOf()
      dirtyFor.current = null
      try {
        void fetch(`/api/files/${id}/text/${FILE}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          keepalive: true,
          body: JSON.stringify({ content: JSON.stringify(payload, null, 2) }),
        })
      } catch { /* best effort */ }
    }
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [projectId])

  // smontaggio (cambio passo, ritorno alla dashboard): il timeout pendente
  // verrebbe solo cancellato e le ultime modifiche perse
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (retryTimer.current) clearTimeout(retryTimer.current)
      if (dirtyFor.current) void persist(dirtyFor.current)
    }
  }, [])

  return status
}
