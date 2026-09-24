import { isValidCents, parsePriceToCents } from '@/lib/payments/price'

export const MAX_DELIVERABLE_LENGTH = 200
export const MAX_DELIVERY_TIME_LENGTH = 80

const CURRENCY_PATTERN = /^[a-z]{3}$/

export interface ServiceFields {
  is_paid: boolean
  price_cents: number | null
  monthly_fee_cents: number | null
  currency: string
  deliverable: string | null
  delivery_time: string | null
}

export interface ServiceFieldsResult {
  fields?: ServiceFields
  error?: string
}

function readShortText(value: unknown, max: number, label: string): { text: string | null; error?: string } {
  if (value === undefined || value === null) return { text: null }
  if (typeof value !== 'string') return { text: null, error: `${label} must be text` }
  const text = value.trim()
  if (text.length > max) return { text: null, error: `${label} must be ${max} characters or fewer` }
  return { text: text || null }
}

/**
 * Read the service part of an event type from a save request.
 *
 * Money arrives either as the dollars the owner typed (price, monthly_fee) or
 * as an integer count of cents (price_cents, monthly_fee_cents), and leaves as
 * cents only. A paid service must have a price above zero. A free one stores
 * no money at all, so an old price cannot come back when it is toggled on
 * again without being looked at.
 */
export function readServiceFields(body: Record<string, unknown>): ServiceFieldsResult {
  const isPaid = body.is_paid === true

  const deliverable = readShortText(body.deliverable, MAX_DELIVERABLE_LENGTH, 'Deliverable')
  if (deliverable.error) return { error: deliverable.error }

  const deliveryTime = readShortText(body.delivery_time, MAX_DELIVERY_TIME_LENGTH, 'Delivery time')
  if (deliveryTime.error) return { error: deliveryTime.error }

  let currency = 'usd'
  if (body.currency !== undefined && body.currency !== null) {
    if (typeof body.currency !== 'string' || !CURRENCY_PATTERN.test(body.currency.toLowerCase())) {
      return { error: 'Currency must be a three letter code' }
    }
    currency = body.currency.toLowerCase()
  }

  if (!isPaid) {
    return {
      fields: {
        is_paid: false,
        price_cents: null,
        monthly_fee_cents: null,
        currency,
        deliverable: deliverable.text,
        delivery_time: deliveryTime.text,
      },
    }
  }

  const priceCents = readCents(body.price_cents, body.price)
  if (!isValidCents(priceCents) || priceCents === 0) {
    return { error: 'Enter a price for a paid event type, like 250 or 49.99' }
  }

  let monthlyFeeCents: number | null = null
  const monthlyGiven = hasValue(body.monthly_fee_cents) || hasValue(body.monthly_fee)
  if (monthlyGiven) {
    monthlyFeeCents = readCents(body.monthly_fee_cents, body.monthly_fee)
    if (!isValidCents(monthlyFeeCents)) {
      return { error: 'Enter the monthly fee as an amount, like 25 or 19.99, or leave it blank' }
    }
    if (monthlyFeeCents === 0) monthlyFeeCents = null
  }

  return {
    fields: {
      is_paid: true,
      price_cents: priceCents,
      monthly_fee_cents: monthlyFeeCents,
      currency,
      deliverable: deliverable.text,
      delivery_time: deliveryTime.text,
    },
  }
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function readCents(cents: unknown, typed: unknown): number | null {
  if (hasValue(cents)) {
    return typeof cents === 'number' ? parsePriceToCents(cents) : null
  }
  if (typeof typed === 'string' || typeof typed === 'number') {
    return parsePriceToCents(typed)
  }
  return null
}
