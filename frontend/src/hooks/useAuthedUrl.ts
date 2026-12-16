import { useEffect, useState } from 'react'
import { apiClient } from '@/api/client'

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
