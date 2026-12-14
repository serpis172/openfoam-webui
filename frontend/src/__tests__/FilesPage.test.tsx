// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('react-router-dom', () => ({ useParams: () => ({ projectId: 'c1' }) }))
vi.mock('@/api/files', () => ({
  filesApi: { list: vi.fn(), readText: vi.fn(), saveText: vi.fn(), downloadAll: vi.fn() },
}))
vi.mock('@/api/client', () => ({ downloadBlob: vi.fn() }))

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

  it('chiede conferma prima di scartare le modifiche non salvate', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPage()

    fireEvent.click(await screen.findByText('system/controlDict'))
    const editor = (await screen.findByLabelText('Contenuto di system/controlDict')) as HTMLTextAreaElement
    fireEvent.change(editor, { target: { value: 'non salvato' } })

    fireEvent.click(screen.getByText('constant/triSurface/wing.stl'))
    expect(confirmSpy).toHaveBeenCalled()
    expect(screen.queryByLabelText('Contenuto di constant/triSurface/wing.stl')).toBeNull()

    confirmSpy.mockReturnValue(true)
    fireEvent.click(screen.getByText('constant/triSurface/wing.stl'))
    expect(await screen.findByText('File non modificabile qui')).toBeTruthy()
    confirmSpy.mockRestore()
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

  it('spiega quando non ci sono file', async () => {
    list.mockResolvedValue({ files: [] })
    renderPage()

    expect(await screen.findByText(/Nessun file. Salva la configurazione o genera la mesh./)).toBeTruthy()
  })
})
