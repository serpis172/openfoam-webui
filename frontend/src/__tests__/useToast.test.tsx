// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider, useToast } from '@/hooks/useToast'

function Trigger() {
  const { toast } = useToast()
  return (
    <button onClick={() => toast({ title: 'Salvato', description: 'config.json scritto' })}>
      Mostra
    </button>
  )
}

function renderWithProvider() {
  return render(
    <ToastProvider>
      <Trigger />
    </ToastProvider>,
  )
}

describe('useToast / ToastProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('mostra il toast con titolo e descrizione', () => {
    renderWithProvider()
    fireEvent.click(screen.getByText('Mostra'))

    expect(screen.getByText('Salvato')).toBeTruthy()
    expect(screen.getByText('config.json scritto')).toBeTruthy()
  })

  it('annuncia i messaggi agli screen reader', () => {
    renderWithProvider()
    fireEvent.click(screen.getByText('Mostra'))

    const region = screen.getByRole('status')
    expect(region.getAttribute('aria-live')).toBe('polite')
    expect(region.textContent).toContain('Salvato')
    // la X ha un nome accessibile
    expect(screen.getByLabelText('Chiudi il messaggio «Salvato»')).toBeTruthy()
  })

  it('chiude il toast dal pulsante X', () => {
    const { container } = renderWithProvider()
    fireEvent.click(screen.getByText('Mostra'))
    expect(screen.getByText('Salvato')).toBeTruthy()

    // il primo button è il trigger, il secondo la X del toast
    const dismiss = container.querySelectorAll('button')[1]
    fireEvent.click(dismiss)

    expect(screen.queryByText('Salvato')).toBeNull()
  })

  it('sparisce da solo dopo 5 secondi', () => {
    renderWithProvider()
    fireEvent.click(screen.getByText('Mostra'))

    act(() => void vi.advanceTimersByTime(4999))
    expect(screen.getByText('Salvato')).toBeTruthy()

    act(() => void vi.advanceTimersByTime(1))
    expect(screen.queryByText('Salvato')).toBeNull()
  })

  it('accetta un toast senza descrizione e uno distruttivo', () => {
    function Variants() {
      const { toast } = useToast()
      return (
        <>
          <button onClick={() => toast({ title: 'Solo titolo' })}>Semplice</button>
          <button onClick={() => toast({ title: 'Errore', variant: 'destructive' })}>Errore</button>
        </>
      )
    }
    const { container } = render(
      <ToastProvider>
        <Variants />
      </ToastProvider>,
    )

    fireEvent.click(screen.getByText('Semplice'))
    fireEvent.click(screen.getByText('Errore'))

    expect(screen.getByText('Solo titolo')).toBeTruthy()
    // "Errore" è sia l'etichetta del pulsante sia il titolo del toast
    expect(screen.getByRole('heading', { name: 'Errore' })).toBeTruthy()
    expect(container.querySelector('.border-destructive')).toBeTruthy()
  })

  it('usa useToast fuori dal provider lancia un errore chiaro', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function Bare() {
      useToast()
      return null
    }
    expect(() => render(<Bare />)).toThrow('useToast must be used within ToastProvider')
    spy.mockRestore()
  })
})
