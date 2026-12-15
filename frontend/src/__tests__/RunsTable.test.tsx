// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/api/runs', () => ({ runsApi: { cancel: vi.fn(), remove: vi.fn() } }))

import { runsApi } from '@/api/runs'
import { RunsTable } from '@/components/tables/RunsTable'
import { ToastProvider } from '@/hooks/useToast'
import type { Run } from '@/types/run'

const cancel = vi.mocked(runsApi.cancel)
const remove = vi.mocked(runsApi.remove)

function run(overrides: Partial<Run> = {}): Run {
  return {
    id: 'job-abcdef12',
    projectId: 'p1',
    status: 'running',
    progress: 0.4,
    currentStep: 'simpleFoam',
    cores: 4,
    ...overrides,
  } as Run
}

function renderTable(runs: Run[], onCancelled?: () => void) {
  return render(
    <ToastProvider>
      <RunsTable runs={runs} onCancelled={onCancelled} />
    </ToastProvider>,
  )
}

describe('RunsTable', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    cancel.mockResolvedValue(undefined as never)
    remove.mockResolvedValue(undefined as never)
  })

  afterEach(cleanup)

  it('mostra lo stato tradotto e lo step corrente', () => {
    const { container } = renderTable([run({ status: 'completed', currentStep: 'foamToVTK' })])

    expect(container.textContent).toContain('Completato')
    expect(container.textContent).toContain('foamToVTK')
    expect(container.textContent).toContain('job-abcd')
  })

  it('permette il cancel solo su una run ancora in corso', () => {
    const { container } = renderTable([
      run({ id: 'in-corso', status: 'running' }),
      run({ id: 'finita', status: 'completed' }),
    ])

    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[title="Annulla simulazione"]'),
    )
    // solo la run in corso ha un bottone abilitato con quel titolo
    expect(buttons).toHaveLength(1)
    expect(buttons[0].disabled).toBe(false)
    expect(
      container.querySelectorAll<HTMLButtonElement>('button[title="Non annullabile: già conclusa"]'),
    ).toHaveLength(1)
  })

  it('annulla la run e ricarica lo storico', async () => {
    const onCancelled = vi.fn()
    const { container } = renderTable([run({ id: 'job-1' })], onCancelled)

    const button = container.querySelector<HTMLButtonElement>(
      'button[title="Annulla simulazione"]',
    )!
    fireEvent.click(button)

    await waitFor(() => expect(cancel).toHaveBeenCalledWith('job-1'))
    await waitFor(() => expect(onCancelled).toHaveBeenCalled())
    expect(screen.getByText('Annullamento richiesto')).toBeTruthy()
  })

  it('elimina una run conclusa dopo la conferma', async () => {
    const onDeleted = vi.fn()
    const { container } = render(
      <ToastProvider>
        <RunsTable runs={[run({ id: 'finita', status: 'completed' })]} onDeleted={onDeleted} />
      </ToastProvider>,
    )

    const button = container.querySelector<HTMLButtonElement>('button[title="Elimina dallo storico"]')!
    fireEvent.click(button)

    // il clic apre il dialogo, non elimina
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(remove).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('Elimina run'))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('p1', 'finita'))
    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
  })

  it('non elimina se il dialogo viene annullato', async () => {
    const { container } = renderTable([run({ id: 'finita', status: 'completed' })])

    fireEvent.click(container.querySelector<HTMLButtonElement>('button[title="Elimina dallo storico"]')!)
    fireEvent.click(screen.getByText('Annulla'))

    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(remove).not.toHaveBeenCalled()
  })

  it('non elimina una run in corso', () => {
    const { container } = renderTable([run({ status: 'running' })])

    const button = container.querySelector<HTMLButtonElement>(
      'button[title="Run in corso: annullala prima"]',
    )!
    expect(button.disabled).toBe(true)
  })

  it('mostra un messaggio quando non ci sono run', () => {
    const { container } = renderTable([])

    expect(container.textContent).toContain('Nessuna simulazione')
  })
})
