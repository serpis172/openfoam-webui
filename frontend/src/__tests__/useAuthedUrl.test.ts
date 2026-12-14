// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const get = vi.fn()
vi.mock('@/api/client', () => ({ get: (...args: unknown[]) => get(...args), apiClient: { get: (...args: unknown[]) => get(...args) } }))

import { useAuthedObjectUrl } from '@/hooks/useAuthedUrl'

describe('useAuthedObjectUrl', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:immagine'),
      revokeObjectURL: vi.fn(),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('senza path non scarica nulla', () => {
    const { result } = renderHook(() => useAuthedObjectUrl(null))

    expect(result.current).toBeNull()
    expect(get).not.toHaveBeenCalled()
  })

  it('toglie il prefisso /api e crea un blob url', async () => {
    get.mockResolvedValue({ data: new Blob(['x']) })
    const { result } = renderHook(() => useAuthedObjectUrl('/api/files/c1/download/x.png'))

    await waitFor(() => expect(result.current).toBe('blob:immagine'))
    expect(get).toHaveBeenCalledWith('/files/c1/download/x.png', { responseType: 'blob' })
    expect(URL.createObjectURL).toHaveBeenCalled()
  })

  it('su errore resta null', async () => {
    get.mockRejectedValue(new Error('401'))
    const { result } = renderHook(() => useAuthedObjectUrl('/api/files/c1/x'))

    await waitFor(() => expect(get).toHaveBeenCalled())
    expect(result.current).toBeNull()
  })

  it('revoca il blob url allo smontaggio', async () => {
    get.mockResolvedValue({ data: new Blob(['x']) })
    const { result, unmount } = renderHook(() => useAuthedObjectUrl('/api/files/c1/x'))

    await waitFor(() => expect(result.current).toBe('blob:immagine'))
    unmount()

    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:immagine')
  })
})
