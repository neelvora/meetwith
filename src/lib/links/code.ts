import { randomBytes } from 'crypto'

/** No 0, 1, o, i or l, so a code printed on a card can be typed back in. */
export const LINK_CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'
export const LINK_CODE_LENGTH = 8
export const MAX_LINK_CODE_LENGTH = 16

const LINK_CODE_PATTERN = new RegExp(`^[${LINK_CODE_ALPHABET}]{1,${MAX_LINK_CODE_LENGTH}}$`)

// The largest multiple of the alphabet size that fits in a byte. Bytes at or
// above it are thrown away so every character is equally likely.
const BYTE_CEILING = 256 - (256 % LINK_CODE_ALPHABET.length)

export function generateLinkCode(length = LINK_CODE_LENGTH): string {
  let code = ''
  while (code.length < length) {
    for (const byte of randomBytes(length * 2)) {
      if (byte >= BYTE_CEILING) continue
      code += LINK_CODE_ALPHABET[byte % LINK_CODE_ALPHABET.length]
      if (code.length === length) break
    }
  }
  return code
}

export function isLinkCode(value: unknown): value is string {
  return typeof value === 'string' && LINK_CODE_PATTERN.test(value)
}

/** A code as someone might type it from a card: trimmed and lowercased. Null when it cannot be a code. */
export function normalizeLinkCode(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const code = value.trim().toLowerCase()
  return isLinkCode(code) ? code : null
}
