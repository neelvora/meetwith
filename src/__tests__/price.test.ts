import { describe, it, expect } from 'vitest'
import { parsePriceToCents, formatCents, centsToInput, isValidCents, MAX_PRICE_CENTS } from '@/lib/payments/price'

describe('parsePriceToCents', () => {
  it('reads whole dollars, cents and a leading dollar sign', () => {
    expect(parsePriceToCents('49')).toBe(4900)
    expect(parsePriceToCents('49.9')).toBe(4990)
    expect(parsePriceToCents('49.99')).toBe(4999)
    expect(parsePriceToCents('$1,250.00')).toBe(125000)
    expect(parsePriceToCents(' 0 ')).toBe(0)
  })

  it('accepts an integer count of cents and nothing else numeric', () => {
    expect(parsePriceToCents(4999)).toBe(4999)
    expect(parsePriceToCents(49.99)).toBeNull()
    expect(parsePriceToCents(-1)).toBeNull()
  })

  it('rejects anything that is not a plain amount', () => {
    expect(parsePriceToCents('')).toBeNull()
    expect(parsePriceToCents('abc')).toBeNull()
    expect(parsePriceToCents('49.999')).toBeNull()
    expect(parsePriceToCents('-5')).toBeNull()
    expect(parsePriceToCents('1e3')).toBeNull()
    expect(parsePriceToCents(null)).toBeNull()
    expect(parsePriceToCents(undefined)).toBeNull()
  })

  it('caps the amount', () => {
    expect(parsePriceToCents('1000000')).toBe(MAX_PRICE_CENTS)
    expect(parsePriceToCents('1000000.01')).toBeNull()
  })
})

describe('formatCents and centsToInput', () => {
  it('formats by integer arithmetic', () => {
    expect(formatCents(4999)).toBe('$49.99')
    expect(formatCents(100)).toBe('$1.00')
    expect(formatCents(5)).toBe('$0.05')
    expect(formatCents(125000)).toBe('$1,250.00')
    expect(formatCents(4999, 'eur')).toBe('EUR 49.99')
  })

  it('round trips through the input field', () => {
    expect(centsToInput(4999)).toBe('49.99')
    expect(centsToInput(4900)).toBe('49.00')
    expect(centsToInput(null)).toBe('')
    expect(parsePriceToCents(centsToInput(4999))).toBe(4999)
  })

  it('knows a valid stored amount', () => {
    expect(isValidCents(0)).toBe(true)
    expect(isValidCents(4999)).toBe(true)
    expect(isValidCents(49.99)).toBe(false)
    expect(isValidCents('4999')).toBe(false)
    expect(isValidCents(null)).toBe(false)
  })
})
