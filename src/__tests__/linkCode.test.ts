import { describe, it, expect } from 'vitest'
import {
  generateLinkCode,
  isLinkCode,
  LINK_CODE_ALPHABET,
  LINK_CODE_LENGTH,
  normalizeLinkCode,
} from '@/lib/links/code'

describe('link codes', () => {
  it('are eight characters long', () => {
    expect(LINK_CODE_LENGTH).toBe(8)
    for (let i = 0; i < 50; i++) {
      expect(generateLinkCode()).toHaveLength(8)
    }
  })

  it('use only the code alphabet', () => {
    for (let i = 0; i < 200; i++) {
      for (const char of generateLinkCode()) {
        expect(LINK_CODE_ALPHABET).toContain(char)
      }
    }
  })

  it('never contain characters that are easy to misread in print', () => {
    for (const char of ['0', '1', 'o', 'i', 'l']) {
      expect(LINK_CODE_ALPHABET).not.toContain(char)
    }
    const many = Array.from({ length: 500 }, () => generateLinkCode()).join('')
    expect(many).not.toMatch(/[01oil]/)
  })

  it('are distinct across many generations', () => {
    const codes = new Set(Array.from({ length: 5000 }, () => generateLinkCode()))
    expect(codes.size).toBe(5000)
  })

  it('accepts a code and rejects anything outside the alphabet or over 16 characters', () => {
    expect(isLinkCode(generateLinkCode())).toBe(true)
    expect(isLinkCode('abc123')).toBe(false)
    expect(isLinkCode('ABCDEFGH')).toBe(false)
    expect(isLinkCode('a'.repeat(17))).toBe(false)
    expect(isLinkCode('')).toBe(false)
    expect(isLinkCode(42)).toBe(false)
  })

  it('reads a code typed in capitals with spaces around it', () => {
    expect(normalizeLinkCode('  ABCD2345 ')).toBe('abcd2345')
    expect(normalizeLinkCode('abc-123')).toBeNull()
  })
})
