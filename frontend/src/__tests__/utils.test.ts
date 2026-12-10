import { afterEach, describe, expect, it, vi } from 'vitest'
import { cn, debounce, formatBytes, formatDate, formatDuration, truncate } from '@/lib/utils'
import { baseCellSize, cellSizeAtLevel, estimateCellCount } from '@/lib/meshEstimate'
import type { MeshSettings } from '@/types/mesh'

describe('utils', () => {
  it('cn unisce le classi e rimuove i conflitti', () => {
    expect(cn('p-2', false && 'x', 'p-4')).toBe('p-4')
  })

  it('formatBytes usa le unità binarie', () => {
    expect(formatBytes(0)).toBe('0 Bytes')
    expect(formatBytes(1024)).toBe('1 KB')
    expect(formatBytes(1536)).toBe('1.5 KB')
  })

  it('formatDate rende una data italiana', () => {
    expect(formatDate('2026-12-10T10:00:00Z')).toContain('2026')
  })

  it('formatDuration sceglie la granularità', () => {
    expect(formatDuration(45)).toBe('45s')
    expect(formatDuration(90)).toBe('1m 30s')
    expect(formatDuration(3661)).toBe('1h 1m 1s')
  })

  it('truncate taglia solo le stringhe lunghe', () => {
    expect(truncate('corto', 10)).toBe('corto')
    expect(truncate('una stringa lunga', 6)).toBe('una st...')
  })
})

describe('debounce', () => {
  afterEach(() => vi.useRealTimers())

  it('esegue una sola volta dopo l attesa', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const debounced = debounce(fn, 100)

    debounced('a')
    debounced('b')
    expect(fn).not.toHaveBeenCalled()

    vi.advanceTimersByTime(100)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('b')
  })
})

const mesh = {
  domainMin: [0, 0, 0],
  domainMax: [2, 1, 1],
  cells: [20, 10, 10],
  meshType: 'blockMesh',
  surfaceRefinement: 0,
  refinementDistances: [],
  refinementBoxes: [],
} as unknown as MeshSettings

describe('meshEstimate', () => {
  it('calcola la cella base su ogni asse', () => {
    expect(baseCellSize(mesh)).toEqual([0.1, 0.1, 0.1])
  })

  it('dimezza la cella a ogni livello', () => {
    expect(cellSizeAtLevel(0.1, 0)).toBeCloseTo(0.1)
    expect(cellSizeAtLevel(0.1, 2)).toBeCloseTo(0.025)
  })

  it('blockMesh non ha raffinamento', () => {
    const estimate = estimateCellCount(mesh)
    expect(estimate.base).toBe(2000)
    expect(estimate.withRefinement).toBe(2000)
  })
})
