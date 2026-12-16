import { useCallback, useEffect, useState } from 'react'
import { Trash2, UserPlus, UserX, UserCheck } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { usersApi, type UserAccount } from '@/api/users'
import { formatApiError } from '@/api/client'
import { useAuthStore } from '@/stores/authStore'
import { useI18n } from '@/i18n'

/** Gestione account locali (solo amministratori). Ruoli: admin e user. */
export function UsersCard() {
  const { role } = useAuthStore()
  const { t } = useI18n()
  const canManage = role === 'admin'

  const [users, setUsers] = useState<UserAccount[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ username: '', password: '', role: 'user' as 'admin' | 'user' })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await usersApi.list()
      setUsers(data.users)
    } catch (err) {
      setError(formatApiError(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (canManage) void load()
  }, [canManage, load])

  if (!canManage) return null

  const create = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await usersApi.create(form.username, form.password, form.role)
      setForm({ username: '', password: '', role: 'user' })
      await load()
    } catch (err) {
      setError(formatApiError(err))
    } finally {
      setBusy(false)
    }
  }

  const toggle = async (user: UserAccount) => {
    setError(null)
    try {
      await usersApi.update(user.username, { disabled: !user.disabled })
      await load()
    } catch (err) {
      setError(formatApiError(err))
    }
  }

  const remove = async (user: UserAccount) => {
    setError(null)
    try {
      await usersApi.remove(user.username)
      await load()
    } catch (err) {
      setError(formatApiError(err))
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Utenti')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">
          {t('Gestisci gli account e i ruoli del servizio. Gli amministratori vedono tutti i progetti e gestiscono gli utenti; gli utenti standard vedono i propri progetti e quelli condivisi.')}
        </p>

        {error && <p role="alert" className="text-xs text-bad-strong dark:text-bad">{error}</p>}

        <div className="space-y-2">
          {loading && users.length === 0 && (
            <p className="text-xs text-muted-foreground">{t('Caricamento…')}</p>
          )}
          {!loading && users.length === 0 && (
            <p className="text-xs text-muted-foreground">
              {t('Nessun utente locale: vale l\'account AUTH_PASSWORD del backend.')}
            </p>
          )}
          {users.map((user) => (
            <div key={user.username} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
              <div className="min-w-0">
                <span className="font-medium">{user.username}</span>
                <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px]">
                  {user.role === 'admin' ? t('Amministratore') : t('Utente standard')}
                </span>
                {user.disabled && (
                  <span className="ml-2 text-[11px] text-muted-foreground">{t('Disattivato')}</span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  title={user.disabled ? t('Riattiva') : t('Disattiva')}
                  aria-label={`${user.disabled ? t('Riattiva') : t('Disattiva')} ${user.username}`}
                  onClick={() => void toggle(user)}
                >
                  {user.disabled ? <UserCheck className="w-4 h-4" /> : <UserX className="w-4 h-4" />}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  title={t('Elimina')}
                  aria-label={`${t('Elimina')} ${user.username}`}
                  onClick={() => void remove(user)}
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={create} className="space-y-2 border-t pt-3">
          <h3 className="flex items-center gap-1.5 text-sm font-medium">
            <UserPlus className="w-4 h-4" /> {t('Nuovo utente')}
          </h3>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs">
              {t('Utente')}
              <input
                className="mt-1 w-full px-2 py-1.5 rounded-md border bg-background text-sm"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                autoComplete="off"
              />
            </label>
            <label className="text-xs">
              {t('Password')}
              <input
                type="password"
                className="mt-1 w-full px-2 py-1.5 rounded-md border bg-background text-sm"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                autoComplete="new-password"
              />
            </label>
          </div>
          <label className="block text-xs">
            {t('Ruolo')}
            <select
              className="mt-1 w-full px-2 py-1.5 rounded-md border bg-background text-sm"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as 'admin' | 'user' })}
            >
              <option value="user">{t('Utente standard')}</option>
              <option value="admin">{t('Amministratore')}</option>
            </select>
          </label>
          <Button type="submit" size="sm" disabled={busy || !form.username.trim() || form.password.length < 8}>
            {t('Crea utente')}
          </Button>
          <p className="text-[11px] text-muted-foreground">
            {t('La password deve avere almeno 8 caratteri.')}
          </p>
        </form>
      </CardContent>
    </Card>
  )
}
