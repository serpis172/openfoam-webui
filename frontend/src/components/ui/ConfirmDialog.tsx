import React from 'react'
import { Dialog, DialogContent } from './Dialog'
import { Button } from './Button'

interface ConfirmDialogProps {
  open: boolean
  title: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** Conferma in stile progetto al posto di `window.confirm`: il dialogo nativo
 * non segue il tema, non si annulla con Esc e non e' controllabile nei test. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Conferma',
  cancelLabel = 'Annulla',
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onCancel() }}>
      <DialogContent className="w-[min(28rem,calc(100vw-2rem))] p-5">
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-title"
          onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }}
        >
          <h3 id="confirm-title" className="text-lg font-semibold">{title}</h3>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="outline" onClick={onCancel} autoFocus>{cancelLabel}</Button>
            <Button variant={destructive ? 'destructive' : 'default'} onClick={onConfirm}>{confirmLabel}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
