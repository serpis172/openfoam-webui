// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('react-router-dom', () => ({ useParams: () => ({ projectId: 'c1' }) }))
vi.mock('@/api/files', () => ({
  filesApi: { list: vi.fn(), readText: vi.fn(), saveText: vi.fn(), downloadAll: vi.fn() },
}))
vi.mock('@/api/client', () => ({
  downloadBlob: vi.fn(),
  formatApiError: (e: unknown) => (e as Error).message,
}))

import { filesApi } from '@/api/files'
import { downloadBlob } from '@/api/client'
import { FilesPage } from '@/features/files/FilesPage'
import { ToastProvider } from '@/hooks/useToast'

const list = vi.mocked(filesApi.list)
const readText = vi.mocked(filesApi.readText)
const saveText = vi.mocked(filesApi.saveText)
const downloadAll = vi.mocked(filesApi.downloadAll)
const download = vi.mocked(downloadBlob)

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <FilesPage />
      </ToastProvider>
    </QueryClientProvider>,
  )
}

describe('FilesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    list.mockResolvedValue({
      files: [
        { path: 'system/controlDict', size: 512 },
        { path: 'constant/triSurface/wing.stl', size: 2048 },
        { path: 'VTK/0/internal.vtk', size: 100 },
        { path: 'processor0/0/U', size: 200 },
      ],
    })
    readText.mockResolvedValue({ path: 'system/controlDict', content: 'FoamFile\n{\n}\n' })
    saveText.mockResolvedValue({ status: 'ok' })
    downloadAll.mockResolvedValue(undefined)
  })

  afterEach(cleanup)

  it('elenca solo i file modificabili e filtra per nome', async () => {
    const { container } = renderPage()

    expect(await screen.findByText('system/controlDict')).toBeTruthy()
    expect(screen.getByText('constant/triSurface/wing.stl')).toBeTruthy()
    expect(screen.queryByText('VTK/0/internal.vtk')).toBeNull()
    expect(screen.queryByText('processor0/0/U')).toBeNull()

    fireEvent.change(screen.getByLabelText('Filtra file'), { target: { value: 'stl' } })
    expect(screen.queryByText('system/controlDict')).toBeNull()
    expect(screen.getByText('constant/triSurface/wing.stl')).toBeTruthy()
    expect(container.textContent).toContain('2.0 kB')
  })

  it('apre un dizionario, lo modifica e lo salva', async () => {
    renderPage()

    fireEvent.click(await screen.findByText('system/controlDict'))
    const editor = (await screen.findByLabelText('Contenuto di system/controlDict')) as HTMLTextAreaElement
    expect(editor.value).toContain('FoamFile')
    expect(readText).toHaveBeenCalledWith('c1', 'system/controlDict')

    fireEvent.change(editor, { target: { value: 'modificato' } })
    fireEvent.click(screen.getByText('Salva'))

    await waitFor(() => expect(saveText).toHaveBeenCalledWith('c1', 'system/controlDict', 'modificato'))
    expect(await screen.findByText('File salvato')).toBeTruthy()
    expect(screen.queryByText('Salva')).toBeTruthy()
  })

  it('non apre i file binari e dice di scaricarli', async () => {
    renderPage()

    fireEvent.click(await screen.findByText('constant/triSurface/wing.stl'))

    expect(await screen.findByText('File non modificabile qui')).toBeTruthy()
    expect(screen.queryByLabelText('Contenuto di constant/triSurface/wing.stl')).toBeNull()
  })

  it('chiede conferma nel dialogo prima di scartare le modifiche', async () => {
    renderPage()

    fireEvent.click(await screen.findByText('system/controlDict'))
    const editor = (await screen.findByLabelText('Contenuto di system/controlDict')) as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: 'non salvato' } })

    // primo clic: si apre il dialogo e non succede altro
    fireEvent.click(screen.getByText('constant/triSurface/wing.stl'))
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(screen.queryByLabelText('Contenuto di constant/triSurface/wing.stl')).toBeNull()

    fireEvent.click(screen.getByText('Annulla'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect((screen.getByLabelText('Contenuto di system/controlDict') as HTMLTextAreaElement).value).toBe('non salvato')

    fireEvent.click(screen.getByText('constant/triSurface/wing.stl'))
    fireEvent.click(screen.getByText('Scarta e apri'))
    expect(await screen.findByText('File non modificabile qui')).toBeTruthy()
    expect(screen.queryByLabelText('Contenuto di system/controlDict')).toBeNull()
  })

  it('chiede al backend di escludere le cartelle pesanti', async () => {
    renderPage()
    await screen.findByText('system/controlDict')

    expect(list).toHaveBeenCalledWith('c1', '', 'VTK,processor')
  })

  it('spiega quando l elenco non arriva', async () => {
    list.mockRejectedValue(new Error('rete assente'))
    renderPage()

    expect(await screen.findByText(/Impossibile leggere l'elenco file/)).toBeTruthy()
    expect(screen.getByText('Riprova')).toBeTruthy()
  })

  it('mostra l\'errore di lettura del file', async () => {
    readText.mockRejectedValue(new Error('file non leggibile'))
    renderPage()

    fireEvent.click(await screen.findByText('system/controlDict'))

    expect(await screen.findByText('file non leggibile')).toBeTruthy()
  })

  it('scarica il singolo file e lo ZIP del caso', async () => {
    renderPage()

    fireEvent.click(await screen.findByText('system/controlDict'))
    await screen.findByLabelText('Contenuto di system/controlDict')

    const buttons = Array.from(document.querySelectorAll('button')).filter((b) =>
      b.querySelector('svg.lucide-download'),
    )
    // il primo è lo ZIP nell'intestazione, l'ultimo è il file selezionato
    fireEvent.click(buttons[buttons.length - 1])
    expect(download).toHaveBeenCalledWith('/files/c1/download/system/controlDict', 'controlDict')

    fireEvent.click(screen.getByText('ZIP'))
    expect(downloadAll).toHaveBeenCalledWith('c1')
  })

  it('codifica spazi e caratteri speciali nel percorso di download', async () => {
    list.mockResolvedValue({ files: [{ path: 'system/my file #1', size: 10 }] })
    renderPage()

    fireEvent.click(await screen.findByText('system/my file #1'))
    await screen.findByLabelText('Contenuto di system/my file #1')
    fireEvent.click(screen.getByLabelText('Scarica file'))

    expect(download).toHaveBeenCalledWith(
      '/files/c1/download/system/my%20file%20%231',
      'my file #1',
    )
  })

  it('spiega quando non ci sono file', async () => {
    list.mockResolvedValue({ files: [] })
    renderPage()

    expect(await screen.findByText(/Nessun file. Salva la configurazione o genera la mesh./)).toBeTruthy()
  })

  it('mostra i file a pagine di 50 con «Mostra altri»', async () => {
    list.mockResolvedValue({
      files: Array.from({ length: 120 }, (_, i) => ({
        path: `system/f${String(i).padStart(3, '0')}`,
        size: 10,
      })),
    })
    renderPage()
    await screen.findByText('system/f000')

    const rows = () => screen.getByLabelText('Elenco file').querySelectorAll('button')
    expect(rows().length).toBe(50)
    expect(screen.queryByText('system/f050')).toBeNull()

    fireEvent.click(screen.getByText(/Mostra altri 50 file/))
    expect(rows().length).toBe(100)
    expect(screen.getByText('system/f099')).toBeTruthy()
    expect(screen.queryByText('system/f100')).toBeNull()

    fireEvent.click(screen.getByText(/Mostra altri 20 file/))
    expect(rows().length).toBe(120)
    expect(screen.queryByText(/Mostra altri/)).toBeNull()
  })
})
