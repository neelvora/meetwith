/**
 * Money helpers that never touch a float.
 *
 * Prices are stored as an integer count of minor units (cents for USD). The
 * owner types dollars into a text field; parsing that string digit by digit
 * keeps 49.99 from becoming 4998.999.
 */

export const MAX_PRICE_CENTS = 100_000_000 // one million dollars

const PRICE_PATTERN = /^\s*\$?\s*(\d{1,7})(?:\.(\d{1,2}))?\s*$/

/**
 * Turn what the owner typed ("49", "49.9", "$1,250.00") into cents.
 * Returns null for anything that is not a plain non-negative amount.
 */
export function parsePriceToCents(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null
  if (typeof input === 'number') {
    return Number.isInteger(input) && input >= 0 && input <= MAX_PRICE_CENTS ? input : null
  }

  const match = PRICE_PATTERN.exec(input.replace(/,/g, ''))
  if (!match) return null

  const dollars = parseInt(match[1], 10)
  const centsPart = (match[2] || '').padEnd(2, '0')
  const cents = dollars * 100 + parseInt(centsPart, 10)

  return cents <= MAX_PRICE_CENTS ? cents : null
}

/** True when a stored value is a usable amount in minor units. */
export function isValidCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_PRICE_CENTS
}

/**
 * "$49.99" from 4999, by integer division. Only USD-style two-decimal
 * currencies are formatted here, which is all the app sells in.
 */
export function formatCents(cents: number, currency: string = 'usd'): string {
  const whole = Math.floor(cents / 100)
  const fraction = cents % 100
  const symbol = currency.toLowerCase() === 'usd' ? '$' : `${currency.toUpperCase()} `
  const wholeText = whole.toLocaleString('en-US')
  return `${symbol}${wholeText}.${String(fraction).padStart(2, '0')}`
}

/** "49.99" for an input field, or "" when there is no price. */
export function centsToInput(cents: number | null | undefined): string {
  if (!isValidCents(cents)) return ''
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
}

/** "$250.00" or "$250.00 plus $25.00 a month", only for a paid service. */
export function describeServicePrice(service: {
  isPaid?: boolean | null
  priceCents?: number | null
  currency?: string | null
  monthlyFeeCents?: number | null
}): string | null {
  if (!service.isPaid || !isValidCents(service.priceCents)) return null
  const currency = service.currency || 'usd'
  const price = formatCents(service.priceCents, currency)
  if (isValidCents(service.monthlyFeeCents) && service.monthlyFeeCents > 0) {
    return `${price} plus ${formatCents(service.monthlyFeeCents, currency)} a month`
  }
  return price
}
