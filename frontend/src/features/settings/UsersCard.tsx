import { useCallback, useEffect, useState } from 'react'
import { Trash2, UserPlus, UserX, UserCheck, KeyRound } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { usersApi, type UserAccount } from '@/api/users'
import { formatApiError } from '@/api/client'
import { useAuthStore } from '@/stores/authStore'
import { useI18n } from '@/i18n'

/** Gestione account locali (solo amministratori). Ruoli: admin e user. */
export function UsersCard() {
  const { role, username: currentUsername } = useAuthStore()
  const { t } = useI18n()
  const canManage = role === 'admin'

  const [users, setUsers] = useState<UserAccount[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [form, setForm] = useState({ username: '', password: '', role: 'user' as 'admin' | 'user' })
  const [busy, setBusy] = useState(false)
  const [pendingConfirm, setPendingConfirm] = useState<{ kind: 'delete' | 'disable'; user: UserAccount } | null>(null)
  const [resetFor, setResetFor] = useState<string | null>(null)
  const [newPassword, setNewPassword] = useState('')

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

  const isSelf = (user: UserAccount) => !!currentUsername && user.username === currentUsername

  const create = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await usersApi.create(form.username, form.password, form.role)
      setForm({ username: '', password: '', role: 'user' })
      setNotice(t('Utente creato.'))
      await load()
    } catch (err) {
      setError(formatApiError(err))
    } finally {
      setBusy(false)
    }
  }

  const applyUpdate = async (user: UserAccount, data: { disabled?: boolean; role?: 'admin' | 'user'; password?: string }, successMessage: string) => {
    setError(null)
    setNotice(null)
    try {
      await usersApi.update(user.username, data)
      setNotice(successMessage)
      await load()
    } catch (err) {
      setError(formatApiError(err))
    }
  }

  const toggle = async (user: UserAccount) => {
    if (isSelf(user)) return
    if (user.disabled) {
      // riattivare non e' distruttivo: nessuna conferma
      await applyUpdate(user, { disabled: false }, t('Utente riattivato.'))
    } else {
      setPendingConfirm({ kind: 'disable', user })
    }
  }

  const remove = async (user: UserAccount) => {
    setError(null)
    setNotice(null)
    try {
      await usersApi.remove(user.username)
      setNotice(t('Utente eliminato.'))
      await load()
    } catch (err) {
      setError(formatApiError(err))
    }
  }

  const submitPassword = async (user: UserAccount) => {
    if (newPassword.length < 8) {
      setError(t('La password deve avere almeno 8 caratteri.'))
      return
    }
    await applyUpdate(user, { password: newPassword }, t('Password aggiornata: le sessioni dell\'utente sono state revocate.'))
    setResetFor(null)
    setNewPassword('')
  }

  const confirmPending = async () => {
    const pending = pendingConfirm
    if (!pending) return
    setPendingConfirm(null)
    if (pending.kind === 'delete') await remove(pending.user)
    else await applyUpdate(pending.user, { disabled: true }, t('Utente disattivato.'))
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
        {notice && <p role="status" className="text-xs text-ok-strong">{notice}</p>}

        <div className="space-y-2">
          {loading && users.length === 0 && (
            <p className="text-xs text-muted-foreground">{t('Caricamento…')}</p>
          )}
          {!loading && users.length === 0 && (
            <p className="text-xs text-muted-foreground">
              {t('Nessun utente locale: vale l\'account AUTH_PASSWORD del backend.')}
            </p>
          )}
          {users.map((user) => {
            const self = isSelf(user)
            return (
              <div key={user.username} className="rounded-md border px-3 py-2 text-sm space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-medium">{user.username}</span>
                    {self && <span className="ml-2 text-[11px] text-muted-foreground">({t('tu')})</span>}
                    <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px]">
                      {user.role === 'admin' ? t('Amministratore') : t('Utente standard')}
                    </span>
                    {user.disabled && (
                      <span className="ml-2 text-[11px] text-muted-foreground">{t('Disattivato')}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <label className="sr-only" htmlFor={`role-${user.username}`}>{t('Ruolo di {user}', { user: user.username })}</label>
                    <select
                      id={`role-${user.username}`}
                      className="rounded-md border bg-background px-1.5 py-1 text-xs"
                      value={user.role}
                      disabled={self}
                      onChange={(e) => void applyUpdate(user, { role: e.target.value as 'admin' | 'user' }, t('Ruolo aggiornato.'))}
                    >
                      <option value="user">{t('Utente standard')}</option>
                      <option value="admin">{t('Amministratore')}</option>
                    </select>
                    <Button
                      variant="ghost"
                      size="icon"
                      title={t('Reimposta password')}
                      aria-label={`${t('Reimposta password')} ${user.username}`}
                      onClick={() => { setResetFor(resetFor === user.username ? null : user.username); setNewPassword('') }}
                    >
                      <KeyRound className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      title={user.disabled ? t('Riattiva') : t('Disattiva')}
                      aria-label={`${user.disabled ? t('Riattiva') : t('Disattiva')} ${user.username}`}
                      disabled={self}
                      onClick={() => void toggle(user)}
                    >
                      {user.disabled ? <UserCheck className="w-4 h-4" /> : <UserX className="w-4 h-4" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      title={t('Elimina')}
                      aria-label={`${t('Elimina')} ${user.username}`}
                      disabled={self}
                      onClick={() => setPendingConfirm({ kind: 'delete', user })}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
                {resetFor === user.username && (
                  <div className="flex items-center gap-2">
                    <label className="text-xs flex-1">
                      {t('Nuova password per {user}', { user: user.username })}
                      <input
                        type="password"
                        autoComplete="new-password"
                        className="mt-1 w-full px-2 py-1.5 rounded-md border bg-background text-sm"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                      />
                    </label>
                    <Button size="sm" onClick={() => void submitPassword(user)} disabled={newPassword.length < 8}>
                      {t('Salva password')}
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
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

      <ConfirmDialog
        open={pendingConfirm !== null}
        title={pendingConfirm?.kind === 'delete'
          ? t('Eliminare l\'utente «{user}»?', { user: pendingConfirm?.user.username ?? '' })
          : t('Disattivare l\'utente «{user}»?', { user: pendingConfirm?.user.username ?? '' })}
        description={pendingConfirm?.kind === 'delete'
          ? t('L\'account viene rimosso e le sue sessioni decadono. I progetti restano.')
          : t('L\'utente non potrà più accedere e le sue sessioni attive decadono.')}
        confirmLabel={pendingConfirm?.kind === 'delete' ? t('Elimina utente') : t('Disattiva utente')}
        destructive
        onConfirm={() => void confirmPending()}
        onCancel={() => setPendingConfirm(null)}
      />
    </Card>
  )
}
