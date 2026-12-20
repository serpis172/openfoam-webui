import { get, post, patch, del } from './client'

export interface UserAccount {
  username: string
  role: 'admin' | 'user'
  disabled: boolean
  created_at?: string
}

export interface DirectoryUser {
  username: string
  role: 'admin' | 'user'
}

export const usersApi = {
  list: () => get<{ users: UserAccount[] }>('/users/'),

  /** Utenti attivi (nome e ruolo) per la condivisione: accessibile anche a chi non è admin. */
  directory: () => get<{ users: DirectoryUser[] }>('/users/directory'),

  create: (username: string, password: string, role: 'admin' | 'user') =>
    post<UserAccount>('/users/', { username, password, role }),

  update: (username: string, data: { password?: string; role?: 'admin' | 'user'; disabled?: boolean }) =>
    patch<UserAccount>(`/users/${encodeURIComponent(username)}`, data),

  remove: (username: string) =>
    del<{ status: string; username: string }>(`/users/${encodeURIComponent(username)}`),
}
