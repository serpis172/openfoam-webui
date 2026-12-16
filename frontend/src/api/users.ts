import { get, post, patch, del } from './client'

export interface UserAccount {
  username: string
  role: 'admin' | 'user'
  disabled: boolean
  created_at?: string
}

export const usersApi = {
  list: () => get<{ users: UserAccount[] }>('/users/'),

  create: (username: string, password: string, role: 'admin' | 'user') =>
    post<UserAccount>('/users/', { username, password, role }),

  update: (username: string, data: { password?: string; role?: 'admin' | 'user'; disabled?: boolean }) =>
    patch<UserAccount>(`/users/${encodeURIComponent(username)}`, data),

  remove: (username: string) =>
    del<{ status: string; username: string }>(`/users/${encodeURIComponent(username)}`),
}
