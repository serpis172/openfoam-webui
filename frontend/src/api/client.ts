import axios from 'axios'
import { translateErrorCode } from '@/lib/apiErrors'

const API_BASE = '/api'
// Nessuna chiave API nel bundle: il browser usa il cookie di sessione
// HttpOnly (login) emesso da /api/auth/login. L'header X-API-Key resta
// solo per script e client esterni.

export function formatApiError(err: unknown): string {
  const anyErr = err as any
  const data = anyErr?.response?.data
  const code = anyErr?.code ?? (typeof data === 'object' && data !== null ? data.code : undefined)
  if (typeof code === 'string' && code !== 'error') {
    const translated = translateErrorCode(code)
    if (translated) return translated
  }
  const detail = anyErr?.detail ?? data?.detail ?? data
  if (typeof detail === 'string' && detail.trim()) return detail
  if (Array.isArray(detail)) {
    const parts = detail
      .map((d: any) => {
        const loc = Array.isArray(d?.loc) ? d.loc.filter((x: any) => x !== 'body').join('.') : ''
        const msg = d?.msg ?? d?.message ?? ''
        return loc ? `${loc}: ${msg}` : String(msg)
      })
      .filter(Boolean)
    if (parts.length) return parts.join('; ')
  }
  if (detail && typeof detail === 'object') {
    if (typeof detail.message === 'string') return detail.message
    try { return JSON.stringify(detail) } catch { /* fallthrough */ }
  }
  // Messaggio axios in inglese ("Request failed with status code 502"):
  // l'interfaccia e' in italiano, quindi si traduce il caso.
  const status = anyErr?.response?.status
  if (typeof status === 'number') return `Errore del server (${status})`
  const msg = anyErr?.message
  if (typeof msg === 'string' && msg.trim() && msg !== 'Network Error') return msg
  return 'Errore API'
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly detail?: unknown,
    readonly code?: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export const apiClient = axios.create({
  baseURL: API_BASE,
  // Necessario perche' il cookie di sessione HttpOnly viaggi anche quando
  // frontend e backend stanno su origini diverse (Vite dev su :3000 -> API
  // su :8000). Same-origin funziona comunque.
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
})

// Interceptor per gestione errori globale
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status
    const detail = error.response?.data?.detail
    const code = error.response?.data?.code
    const message = formatApiError({ detail, code, response: error.response, message: error.message })
    console.error('API Error:', message)

    // 401 = sessione scaduta/revocata. L'evento evita un import circolare
    // (client -> store -> client): lo store ascolta e riporta al login.
    if (status === 401 && !String(error.config?.url ?? '').includes('/auth/')) {
      window.dispatchEvent(new CustomEvent('auth:unauthorized'))
    }

    return Promise.reject(new ApiError(message, status, detail, code))
  }
)

export async function get<T>(
  url: string,
  params?: Record<string, any>,
  config?: { signal?: AbortSignal; timeout?: number },
): Promise<T> {
  const response = await apiClient.get<T>(url, { params, ...config })
  return response.data
}

export async function post<T>(url: string, data?: any): Promise<T> {
  const response = await apiClient.post<T>(url, data)
  return response.data
}

export async function put<T>(url: string, data?: any): Promise<T> {
  const response = await apiClient.put<T>(url, data)
  return response.data
}

export async function patch<T>(url: string, data?: any): Promise<T> {
  const response = await apiClient.patch<T>(url, data)
  return response.data
}

export async function del<T>(url: string): Promise<T> {
  const response = await apiClient.delete<T>(url)
  return response.data
}

export async function upload<T>(url: string, formData: FormData): Promise<T> {
  // ponytail: NON impostare Content-Type qui. Un FormData ha bisogno del
  // boundary che il browser genera da solo in fase di invio - un header
  // manuale "multipart/form-data" senza boundary fa si' che axios/XHR
  // mandi quell'header letterale mentre il body e' comunque codificato
  // con un boundary reale, che il parser multipart del backend non trova
  // da nessuna parte nell'header dichiarato. Lasciando undefined, axios
  // rileva il FormData e imposta Content-Type con il boundary corretto.
  const response = await apiClient.post<T>(url, formData, {
    headers: { 'Content-Type': undefined },
  })
  return response.data
}

// Un link <a href> nativo non gestisce gli errori in modo utile (es. 401
// con sessione scaduta): scarico via axios (cookie di sessione incluso) e
// forzo il download lato client con un blob URL.
export async function downloadBlob(url: string, filename: string): Promise<void> {
  const response = await apiClient.get(url, { responseType: 'blob' })
  const blobUrl = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  link.href = blobUrl
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(blobUrl)
}