import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { projectsApi } from '@/api/projects'
import { usersApi, type UserAccount } from '@/api/users'
import { formatApiError } from '@/api/client'
import { useI18n } from '@/i18n'
import { useToast } from '@/hooks/useToast'

interface ShareDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  owner?: string | null
  sharedWith: string[]
  onSaved: () => void
}

export function ShareDialog({ open, onOpenChange, projectId, owner, sharedWith, onSaved }: ShareDialogProps) {
  const { t } = useI18n()
  const { toast } = useToast()
  const [users, setUsers] = useState<UserAccount[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const sharedKey = (sharedWith ?? []).join('\n')

  useEffect(() => {
    if (!open) return
    setSelected(sharedKey ? sharedKey.split('\n') : [])
    setError(null)
    setLoading(true)
    usersApi
      .list()
      .then((data) => setUsers(data.users))
      .catch((err) => setError(formatApiError(err)))
      .finally(() => setLoading(false))
  }, [open, projectId, sharedKey])

  if (!open) return null

  const toggle = (name: string) => {
    setSelected((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]))
  }

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await projectsApi.share(projectId, selected)
      toast({ title: t('Condivisione aggiornata.') })
      onSaved()
      onOpenChange(false)
    } catch (err) {
      setError(formatApiError(err))
    } finally {
      setBusy(false)
    }
  }

  const candidates = users.filter((u) => u.username !== owner)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[420px] p-6 space-y-4" ariaLabel={t('Condividi progetto')}>
        <h3 className="text-lg font-semibold">{t('Condividi progetto')}</h3>
        <p className="text-xs text-muted-foreground">
          {t('Visibile agli utenti selezionati (oltre al proprietario).')}
        </p>

        {loading ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t('Caricamento…')}
          </p>
        ) : candidates.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('Nessun altro utente da aggiungere.')}</p>
        ) : (
          <div className="space-y-2">
            {candidates.map((user) => (
              <label key={user.username} className={`flex items-center gap-2 text-sm ${user.disabled ? 'opacity-60' : ''}`}>
                <input
                  type="checkbox"
                  disabled={user.disabled}
                  checked={!user.disabled && selected.includes(user.username)}
                  onChange={() => toggle(user.username)}
                />
                <span>{user.username}</span>
                <span className="text-[11px] text-muted-foreground">
                  {user.role === 'admin' ? t('Amministratore') : t('Utente standard')}
                </span>
                {user.disabled && (
                  <span className="text-[11px] text-muted-foreground">({t('Disattivato')})</span>
                )}
              </label>
            ))}
          </div>
        )}

        {error && <p role="alert" className="text-xs text-bad-strong dark:text-bad">{error}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('Annulla')}</Button>
          <Button onClick={() => void save()} disabled={busy}>{t('Salva condivisione')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
