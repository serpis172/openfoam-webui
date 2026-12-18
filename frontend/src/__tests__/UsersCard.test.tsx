// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const list = vi.fn()
const create = vi.fn()
const update = vi.fn()
const remove = vi.fn()

vi.mock('@/api/users', () => ({
  usersApi: {
    list: (...a: unknown[]) => list(...a),
    create: (...a: unknown[]) => create(...a),
    update: (...a: unknown[]) => update(...a),
    remove: (...a: unknown[]) => remove(...a),
  },
}))

vi.mock('@/api/client', () => ({
  formatApiError: (e: unknown) => (e as Error).message,
}))

import { UsersCard } from '@/features/settings/UsersCard'
import { useAuthStore } from '@/stores/authStore'

describe('UsersCard', () => {
  beforeEach(() => {
    list.mockReset().mockResolvedValue({
      users: [
        { username: 'alice', role: 'admin', disabled: false },
        { username: 'bob', role: 'user', disabled: true },
      ],
    })
    create.mockReset().mockResolvedValue({ username: 'carol', role: 'user', disabled: false })
    update.mockReset().mockResolvedValue({ username: 'bob', role: 'user', disabled: false })
    remove.mockReset().mockResolvedValue({ status: 'deleted', username: 'bob' })
    useAuthStore.setState({ role: 'admin', status: 'authenticated', username: 'root', required: true })
  })

  afterEach(cleanup)

  it('non mostra nulla per un utente standard', () => {
    useAuthStore.setState({ role: 'user' })
    const { container } = render(<UsersCard />)
    expect(container.textContent).toBe('')
    expect(list).not.toHaveBeenCalled()
  })

  it('elenca utenti, crea, disattiva e elimina', async () => {
    render(<UsersCard />)
    expect(await screen.findByText('alice')).toBeTruthy()
    expect(screen.getByText('bob')).toBeTruthy()
    expect(screen.getByText('Disattivato')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Utente'), { target: { value: 'carol' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    fireEvent.change(screen.getByLabelText('Ruolo'), { target: { value: 'admin' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crea utente' }))
    await waitFor(() => expect(create).toHaveBeenCalledWith('carol', 'password123', 'admin'))

    fireEvent.click(screen.getByRole('button', { name: /Riattiva bob/ }))
    await waitFor(() => expect(update).toHaveBeenCalledWith('bob', { disabled: false }))

    fireEvent.click(screen.getByRole('button', { name: /Elimina bob/ }))
    expect(remove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Elimina utente' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('bob'))
  })

  it('mostra lista vuota, disabilita la creazione e riporta gli errori', async () => {
    list.mockResolvedValueOnce({ users: [] })
    render(<UsersCard />)
    expect(await screen.findByText(/Nessun utente locale/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Crea utente' }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.change(screen.getByLabelText('Utente'), { target: { value: 'carol' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    create.mockRejectedValueOnce(new Error('Utente già esistente'))
    fireEvent.click(screen.getByRole('button', { name: 'Crea utente' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Utente già esistente')
  })
})
