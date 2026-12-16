import { get, post } from './client'

export interface AuthMode {
  required: boolean
  username: string | null
  session_ttl_hours: number
  store: 'redis' | 'memory' | string
}

export interface SessionInfo {
  authenticated: boolean
  username: string | null
  role?: 'admin' | 'user' | null
  expires_at: number | null
  required: boolean
}

export const authApi = {
  mode: () => get<AuthMode>('/auth/mode'),

  session: () => get<SessionInfo>('/auth/session'),

  login: (username: string, password: string) =>
    post<{ authenticated: boolean; username: string; role?: 'admin' | 'user'; expires_at: number }>(
      '/auth/login',
      { username, password },
    ),

  logout: () => post<{ authenticated: boolean }>('/auth/logout'),
}
