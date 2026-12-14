// @vitest-environment jsdom
import React from 'react'
import { describe, expect, it, vi } from 'vitest'

const render = vi.fn()
const createRoot = vi.fn(() => ({ render }))

vi.mock('react-dom/client', () => ({ default: { createRoot } }))
vi.mock('@/App', () => ({ default: () => <div>app</div> }))

describe('bootstrap', () => {
  it('monta l\'app nel nodo root dentro tutti i provider', async () => {
    document.body.innerHTML = '<div id="root"></div>'

    await import('@/main')

    const root = document.getElementById('root')
    expect(createRoot).toHaveBeenCalledWith(root)
    expect(render).toHaveBeenCalledTimes(1)

    const tree = render.mock.calls[0][0] as React.ReactElement
    expect(tree.type).toBe(React.StrictMode)
  })
})
