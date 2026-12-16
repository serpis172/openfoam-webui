// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/Card'

describe('ConfirmDialog', () => {
  afterEach(cleanup)

  it('conferma, annulla e si chiude con Esc o clic sullo sfondo', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    const { container, rerender } = render(
      <ConfirmDialog
        open
        title="Eliminare?"
        description="descrizione"
        confirmLabel="Elimina"
        destructive
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )

    fireEvent.click(screen.getByText('Elimina'))
    expect(onConfirm).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByText('Annulla'))
    expect(onCancel).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(2)

    fireEvent.click(container.querySelector('.bg-black\\/50')!)
    expect(onCancel).toHaveBeenCalledTimes(3)

    rerender(<ConfirmDialog open={false} title="x" onConfirm={onConfirm} onCancel={onCancel} />)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})

describe('Card e DialogContent', () => {
  afterEach(cleanup)

  it('renderizza le parti della Card e il contenuto del Dialog', () => {
    render(
      <Card>
        <CardHeader>
          <CardTitle>Titolo</CardTitle>
          <CardDescription>Descrizione</CardDescription>
        </CardHeader>
        <CardFooter>piede</CardFooter>
      </Card>,
    )
    expect(screen.getByText('Titolo')).toBeTruthy()
    expect(screen.getByText('Descrizione')).toBeTruthy()
    expect(screen.getByText('piede')).toBeTruthy()

    render(
      <Dialog open onOpenChange={vi.fn()}>
        <DialogContent>contenuto</DialogContent>
      </Dialog>,
    )
    expect(screen.getByText('contenuto')).toBeTruthy()
  })
})
