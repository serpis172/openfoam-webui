import React, { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: React.ReactNode
}

/** Modale accessibile: portal in body, role dialog, focus trap, Escape,
 * ripristino del focus al trigger, altezza massima con scroll. */
export function Dialog({ open, onOpenChange, children }: DialogProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const previouslyFocused = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    previouslyFocused.current = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onOpenChange(false)
        return
      }
      if (e.key !== 'Tab') return
      const root = containerRef.current
      if (!root) return
      const nodes = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
      if (nodes.length === 0) {
        e.preventDefault()
        root.focus()
        return
      }
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      const active = document.activeElement
      if (e.shiftKey) {
        if (active === first || active === root || !root.contains(active)) {
          e.preventDefault()
          last.focus()
        }
      } else if (active === last || active === root || !root.contains(active)) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const root = containerRef.current
    const focusable = root?.querySelector<HTMLElement>(FOCUSABLE)
    if (focusable) focusable.focus()
    else root?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      previouslyFocused.current?.focus?.()
    }
  }, [open, onOpenChange])

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/50"
        aria-hidden="true"
        onClick={() => onOpenChange(false)}
      />
      <div
        ref={containerRef}
        tabIndex={-1}
        className="relative z-50 max-h-[calc(100vh-2rem)] max-w-[calc(100vw-2rem)] overflow-auto outline-none"
      >
        {children}
      </div>
    </div>,
    document.body,
  )
}

interface DialogContentProps {
  className?: string
  children: React.ReactNode
  ariaLabel?: string
  role?: 'dialog' | 'alertdialog'
}

export function DialogContent({ className, children, ariaLabel, role = 'dialog' }: DialogContentProps) {
  const { t } = useI18n()
  return (
    <div
      role={role}
      aria-modal="true"
      aria-label={ariaLabel ?? t('Finestra di dialogo')}
      className={cn('bg-card rounded-lg border shadow-lg', className)}
    >
      {children}
    </div>
  )
}
