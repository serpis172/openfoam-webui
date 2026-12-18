import { useEffect, useState } from 'react'
import { apiClient } from '@/api/client'

// Cache dei blob per percorso (E4): la Dashboard mostra la stessa miniatura
// anche cambiando vista/pagina e non la riscarica ogni volta. Il blob url
// viene creato/revocato per singolo componente (nessun leak).
const blobCache = new Map<string, Promise<Blob>>()

/** Scarica una risorsa protetta (immagini, GLB...) tramite axios e ritorna un
 * blob URL utilizzabile in <img src>. Il cookie di sessione viene inviato
 * con withCredentials; un <img src> nativo non permette di gestire il 401
 * come fa il client axios. */
export function useAuthedObjectUrl(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!path) { setUrl(null); return }
    let revoked = false
    let created: string | null = null
    const apiPath = path.replace(/^\/api/, '')
    let pending = blobCache.get(apiPath)
    if (!pending) {
      pending = apiClient
        .get(apiPath, { responseType: 'blob' })
        .then((r) => r.data as Blob)
      blobCache.set(apiPath, pending)
      pending.catch(() => blobCache.delete(apiPath))
    }
    pending
      .then((blob) => {
        if (revoked) return
        created = URL.createObjectURL(blob)
        setUrl(created)
      })
      .catch(() => !revoked && setUrl(null))
    return () => {
      revoked = true
      if (created) URL.revokeObjectURL(created)
    }
  }, [path])

  return url
}

/** Svuota la cache dei blob (usato dai test). */
export function clearAuthedObjectUrlCache(): void {
  blobCache.clear()
}
