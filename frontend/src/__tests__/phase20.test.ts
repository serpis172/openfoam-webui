import { describe, expect, it } from 'vitest'
import { formatDecimal, normalizeDecimalInput, parseDecimal } from '@/lib/decimal'

describe('decimal', () => {
  it('accetta virgola e punto fino a 3 decimali', () => {
    expect(parseDecimal('2,435')).toBe(2.435)
    expect(parseDecimal('2.435')).toBe(2.435)
    expect(parseDecimal('-0,5')).toBe(-0.5)
    expect(parseDecimal('')).toBeNull()
    expect(parseDecimal('-')).toBeNull()
    expect(parseDecimal('2,4355')).toBeNull()
    expect(parseDecimal('abc')).toBeNull()
    expect(normalizeDecimalInput('1,')).toBe('1.')
    expect(normalizeDecimalInput('1,2345')).toBeNull()
  })

  it('formatta senza zeri superflui', () => {
    expect(formatDecimal(2.435)).toBe('2.435')
    expect(formatDecimal(3)).toBe('3')
    expect(formatDecimal(Number.NaN)).toBe('')
  })
})
