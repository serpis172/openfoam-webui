import axios from 'axios'

const API_BASE = '/api'

// Chiave letta dall'ambiente a build-time. Viene iniettata da
// scripts/setup.sh / `make frontend` leggendo API_KEY dal .env: senza
// questo passaggio, impostare API_KEY rendeva ogni chiamata 401 perche'
// il bundle non conosceva la chiave.
const API_KEY = import.meta.env.VITE_API_KEY as string | undefined

export const apiClient = axios.create({
  baseURL: API_BASE,
  // Necessario perche' il cookie di sessione HttpOnly viaggi anche quando
  // frontend e backend stanno su origini diverse (Vite dev su :3000 -> API
  // su :8000). Same-origin funziona comunque.
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
    ...(API_KEY ? { 'X-API-Key': API_KEY } : {}),
  },
})

/**
 * Errore API con status e dettaglio originale.
 *
 * Prima l'interceptor sostituiva l'errore axios con `new Error(message)`:
 * i componenti che leggevano `err.response.data.detail` non trovavano piu'
 * nulla, e i 422 di FastAPI (detail = lista di errori) finivano a video
 * come "[object Object]".
 */
export class ApiError extends Error {
  status?: number
  detail?: unknown

  constructor(message: string, status?: number, detail?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

function formatValidationDetail(detail: unknown): string | null {
  if (typeof detail === 'string') return detail

  if (Array.isArray(detail)) {
    return detail
      .map((item: any) => {
        const location = Array.isArray(item?.loc)
          ? item.loc.filter((part: unknown) => part !== 'body').join('.')
          : ''
        const message = item?.msg ?? JSON.stringify(item)
        return location ? `${location}: ${message}` : message
      })
      .join('; ')
  }

  if (detail && typeof detail === 'object') {
    return JSON.stringify(detail)
  }

  return null
}

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status
    const detail = error.response?.data?.detail
    const message = formatValidationDetail(detail) || error.message || 'Errore API'

    console.error('API Error:', status ?? '-', message)

    // 401 = sessione scaduta/revocata. L'evento evita un import circolare
    // (client -> store -> client): lo store ascolta e riporta al login.
    if (status === 401 && !String(error.config?.url ?? '').includes('/auth/')) {
      window.dispatchEvent(new CustomEvent('auth:unauthorized'))
    }

    return Promise.reject(new ApiError(message, status, detail))
  }
)

export async function get<T>(url: string, params?: Record<string, any>): Promise<T> {
  const response = await apiClient.get<T>(url, { params })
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
  // NON impostare Content-Type qui: il boundary multipart lo genera il
  // browser. Un header manuale senza boundary fa fallire il parsing.
  const response = await apiClient.post<T>(url, formData, {
    headers: { 'Content-Type': undefined },
  })
  return response.data
}

// Un <a href> nativo non porta l'header X-API-Key: scarico via axios e
// creo un blob URL lato client.
export async function downloadBlob(url: string, filename: string): Promise<void> {
  const response = await apiClient.get(url, { responseType: 'blob' })
  const blobUrl = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  link.href = blobUrl
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  // Revoca differita: alcuni browser annullano il download se il blob
  // URL sparisce nello stesso task del click.
  setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000)
}
