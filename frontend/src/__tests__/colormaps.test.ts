import { describe, expect, it } from 'vitest'
import { applyColormap, sampleColormap } from '@/lib/colormaps'

describe('colormaps', () => {
  it('estremi e clamp', () => {
    const lo = sampleColormap('greys', 0), hi = sampleColormap('greys', 1)
    expect(sampleColormap('greys', -5)).toEqual(lo)
    expect(sampleColormap('greys', 99)).toEqual(hi)
    expect(hi[0]).toBeGreaterThan(lo[0])
  })
  it('NaN non produce colori NaN', () => {
    expect(sampleColormap('turbo', NaN).every(Number.isFinite)).toBe(true)
  })
  it('applyColormap gestisce range degenere (min == max)', () => {
    const c = applyColormap(new Float32Array([5, 5]), 5, 5, 'viridis')
    expect(Array.from(c).every(Number.isFinite)).toBe(true)
    expect(c.length).toBe(6)
  })
})
