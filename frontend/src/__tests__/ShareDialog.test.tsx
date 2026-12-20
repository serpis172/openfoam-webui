// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const listUsers = vi.fn()
const share = vi.fn()
const toast = vi.fn()

vi.mock('@/api/users', () => ({ usersApi: { directory: (...a: unknown[]) => listUsers(...a) } }))
vi.mock('@/api/projects', () => ({ projectsApi: { share: (...a: unknown[]) => share(...a) } }))
vi.mock('@/api/client', () => ({ formatApiError: (e: unknown) => (e as Error).message }))
vi.mock('@/hooks/useToast', () => ({ useToast: () => ({ toast }) }))

import { ShareDialog } from '@/components/layout/ShareDialog'

describe('ShareDialog', () => {
  const onOpenChange = vi.fn()
  const onSaved = vi.fn()
  const renderIt = (props: Partial<React.ComponentProps<typeof ShareDialog>> = {}) =>
    render(
      <ShareDialog
        open
        onOpenChange={onOpenChange}
        projectId="case123"
        owner="alice"
        sharedWith={['bob']}
        onSaved={onSaved}
        {...props}
      />,
    )

  beforeEach(() => {
    listUsers.mockReset().mockResolvedValue({
      users: [
        { username: 'alice', role: 'admin', disabled: false },
        { username: 'bob', role: 'user', disabled: false },
        { username: 'carol', role: 'user', disabled: false },
      ],
    })
    share.mockReset().mockResolvedValue({ id: 'case123' })
    toast.mockReset()
    onOpenChange.mockReset()
    onSaved.mockReset()
  })

  afterEach(cleanup)

  it('non rende nulla quando è chiuso', () => {
    const { container } = renderIt({ open: false })
    expect(container.textContent).toBe('')
    expect(listUsers).not.toHaveBeenCalled()
  })

  it('esclude il proprietario, salva la selezione e chiude', async () => {
    renderIt()
    expect(await screen.findByText('bob')).toBeTruthy()
    expect(screen.queryByText('alice')).toBeNull()

    // bob è già condiviso (checkbox selezionata), aggiunge carol
    const carol = screen.getByRole('checkbox', { name: /carol/ }) as HTMLInputElement
    expect((screen.getByRole('checkbox', { name: /bob/ }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(carol)
    fireEvent.click(screen.getByRole('button', { name: 'Salva condivisione' }))

    await waitFor(() => expect(share).toHaveBeenCalledWith('case123', ['bob', 'carol']))
    expect(onSaved).toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(toast).toHaveBeenCalled()
  })

  it('descrive la selezione e annulla', async () => {
    renderIt()
    await screen.findByText('bob')
    fireEvent.click(screen.getByRole('checkbox', { name: /bob/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('mostra errore di caricamento e di salvataggio', async () => {
    listUsers.mockRejectedValueOnce(new Error('rete assente'))
    renderIt()
    expect(await screen.findByRole('alert')).toBeTruthy()

    cleanup()
    listUsers.mockResolvedValue({ users: [] })
    share.mockRejectedValueOnce(new Error('403 negato'))
    renderIt()
    expect(await screen.findByText('Nessun altro utente da aggiungere.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salva condivisione' }))
    expect(await screen.findByText('403 negato')).toBeTruthy()
  })
})
