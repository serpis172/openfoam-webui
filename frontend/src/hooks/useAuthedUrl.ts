import { useEffect, useState } from 'react'
import { apiClient } from '@/api/client'

/** Scarica una risorsa protetta da API key (immagini, GLB...) e ritorna un
 * blob URL utilizzabile in <img src>. Un <img src="/api/..."> nativo non
 * puo' mandare l'header X-API-Key, quindi con auth attiva darebbe 401. */
export function useAuthedObjectUrl(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!path) { setUrl(null); return }
    let revoked = false
    let created: string | null = null
    apiClient
      .get(path.replace(/^\/api/, ''), { responseType: 'blob' })
      .then((r) => {
        if (revoked) return
        created = URL.createObjectURL(r.data)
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
