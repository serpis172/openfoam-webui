// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'openfoam-theme'

describe('uiStore theme', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.classList.remove('dark')
    vi.resetModules()
  })

  it('applica subito la classe dark quando il tema salvato è scuro', async () => {
    localStorage.setItem(KEY, 'dark')
    const { useUIStore } = await import('@/stores/uiStore')

    expect(useUIStore.getState().theme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('non applica la classe dark quando il tema salvato è chiaro', async () => {
    localStorage.setItem(KEY, 'light')
    const { useUIStore } = await import('@/stores/uiStore')

    expect(useUIStore.getState().theme).toBe('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('setTheme cambia la classe e salva la preferenza', async () => {
    localStorage.setItem(KEY, 'light')
    const { useUIStore } = await import('@/stores/uiStore')

    useUIStore.getState().setTheme('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(localStorage.getItem(KEY)).toBe('dark')

    useUIStore.getState().setTheme('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(localStorage.getItem(KEY)).toBe('light')
  })
})
