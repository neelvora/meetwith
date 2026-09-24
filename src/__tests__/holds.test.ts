import { describe, it, expect } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'
import {
  fetchBookedPeriods,
  holdExpiry,
  releaseExpiredHolds,
  releaseHold,
  HOLD_MINUTES,
} from '@/lib/booking/holds'

const future = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()

function seed() {
  return new FakeSupabase({
    bookings: [
      { id: 'confirmed', user_id: 'host', status: 'confirmed', start_time: future(60), end_time: future(90), hold_expires_at: null },
      { id: 'held', user_id: 'host', status: 'pending', start_time: future(120), end_time: future(150), hold_expires_at: future(30) },
      { id: 'stale', user_id: 'host', status: 'pending', start_time: future(180), end_time: future(210), hold_expires_at: future(-5) },
      { id: 'cancelled', user_id: 'host', status: 'cancelled', start_time: future(240), end_time: future(270), hold_expires_at: null },
      { id: 'other-host', user_id: 'someone', status: 'confirmed', start_time: future(60), end_time: future(90), hold_expires_at: null },
    ],
    payments: [
      { id: 'pay-held', booking_id: 'held', status: 'pending' },
      { id: 'pay-stale', booking_id: 'stale', status: 'pending' },
    ],
  })
}

describe('booking holds', () => {
  it('holds a time for at least the 30 minutes Stripe needs', () => {
    const from = new Date('2026-09-24T15:00:00Z')
    expect(holdExpiry(from).getTime() - from.getTime()).toBe(HOLD_MINUTES * 60_000)
    expect(HOLD_MINUTES).toBeGreaterThanOrEqual(30)
  })

  it('counts confirmed bookings and live holds as taken, not stale holds or cancellations', async () => {
    const db = seed()
    const periods = await fetchBookedPeriods(db.asClient(), 'host', new Date(), new Date(Date.now() + 24 * 3_600_000))

    expect(periods.map((p) => p.id).sort()).toEqual(['confirmed', 'held'])
  })

  it('releases only a pending booking and its pending payment', async () => {
    const db = seed()

    expect(await releaseHold(db.asClient(), 'held', 'test')).toBe(true)
    expect(await releaseHold(db.asClient(), 'confirmed', 'test')).toBe(false)
    expect(await releaseHold(db.asClient(), 'held', 'test')).toBe(false)

    const held = db.rows('bookings').find((b) => b.id === 'held')!
    expect(held.status).toBe('cancelled')
    expect(held.payment_status).toBe('expired')
    expect(held.cancellation_reason).toBe('test')
    expect(db.rows('payments').find((p) => p.id === 'pay-held')!.status).toBe('expired')

    const confirmed = db.rows('bookings').find((b) => b.id === 'confirmed')!
    expect(confirmed.status).toBe('confirmed')
  })

  it('sweeps holds that have run out and leaves live ones alone', async () => {
    const db = seed()
    expect(await releaseExpiredHolds(db.asClient(), 'host')).toBe(1)

    expect(db.rows('bookings').find((b) => b.id === 'stale')!.status).toBe('cancelled')
    expect(db.rows('bookings').find((b) => b.id === 'held')!.status).toBe('pending')
    expect(db.rows('payments').find((p) => p.id === 'pay-stale')!.status).toBe('expired')
  })
})
