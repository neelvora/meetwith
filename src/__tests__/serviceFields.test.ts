import { describe, it, expect } from 'vitest'
import { readServiceFields } from '@/lib/booking/serviceFields'

describe('readServiceFields', () => {
  it('stores a paid service as cents with its deliverable and delivery time', () => {
    const result = readServiceFields({
      is_paid: true,
      price: '250',
      monthly_fee: '25',
      deliverable: '  A one page site, live on your domain ',
      delivery_time: '2 weeks',
    })

    expect(result.error).toBeUndefined()
    expect(result.fields).toEqual({
      is_paid: true,
      price_cents: 25000,
      monthly_fee_cents: 2500,
      currency: 'usd',
      deliverable: 'A one page site, live on your domain',
      delivery_time: '2 weeks',
    })
  })

  it('accepts cents already counted as integers', () => {
    const result = readServiceFields({ is_paid: true, price_cents: 4999, monthly_fee_cents: 0 })
    expect(result.fields?.price_cents).toBe(4999)
    expect(result.fields?.monthly_fee_cents).toBeNull()
  })

  it('rejects a paid service without a usable price', () => {
    expect(readServiceFields({ is_paid: true }).error).toMatch(/price/i)
    expect(readServiceFields({ is_paid: true, price: '' }).error).toMatch(/price/i)
    expect(readServiceFields({ is_paid: true, price: '0' }).error).toMatch(/price/i)
    expect(readServiceFields({ is_paid: true, price: 'free' }).error).toMatch(/price/i)
    expect(readServiceFields({ is_paid: true, price: '49.999' }).error).toMatch(/price/i)
    expect(readServiceFields({ is_paid: true, price_cents: 49.99 }).error).toMatch(/price/i)
    expect(readServiceFields({ is_paid: true, price_cents: '4999' }).error).toMatch(/price/i)
  })

  it('rejects a monthly fee that is not an amount', () => {
    expect(readServiceFields({ is_paid: true, price: '250', monthly_fee: 'monthly' }).error).toMatch(/monthly/i)
  })

  it('clears money on a free event type and keeps the text', () => {
    const result = readServiceFields({
      is_paid: false,
      price: '250',
      monthly_fee: '25',
      deliverable: 'A call',
    })
    expect(result.fields).toEqual({
      is_paid: false,
      price_cents: null,
      monthly_fee_cents: null,
      currency: 'usd',
      deliverable: 'A call',
      delivery_time: null,
    })
  })

  it('bounds the text fields and the currency', () => {
    expect(readServiceFields({ is_paid: false, deliverable: 'x'.repeat(201) }).error).toMatch(/200/)
    expect(readServiceFields({ is_paid: false, delivery_time: 'x'.repeat(81) }).error).toMatch(/80/)
    expect(readServiceFields({ is_paid: false, currency: 'dollars' }).error).toMatch(/currency/i)
    expect(readServiceFields({ is_paid: false, currency: 'USD' }).fields?.currency).toBe('usd')
  })
})
