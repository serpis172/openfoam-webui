import { post } from './client'

export interface SystemActionResponse {
  status: 'restarting' | 'stopping'
  services: string[]
}

/** Controllo dei servizi WebUI (solo amministratori; richiede il socket
 * Docker montato nell'API). Se non disponibile l'API risponde 503. */
export const systemApi = {
  restart: () => post<SystemActionResponse>('/system/restart'),
  stop: () => post<SystemActionResponse>('/system/stop'),
}
