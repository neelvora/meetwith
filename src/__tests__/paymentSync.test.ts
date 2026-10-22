import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, retrieveCheckoutSession, expireCheckoutSession, finalizeBooking } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  retrieveCheckoutSession: vi.fn(),
  expireCheckoutSession: vi.fn(),
  finalizeBooking: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/payments/stripe', () => ({
  stripe: {},
  retrieveCheckoutSession,
  expireCheckoutSession,
}))
vi.mock('@/lib/booking/confirm', () => ({ finalizeBooking }))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/bookings/[id]/payment-status/route'
import { releaseExpiredHolds } from '@/lib/booking/holds'

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()
const ahead = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()

const paid = { payment_status: 'paid', status: 'complete', payment_intent: 'pi_1', customer: 'cus_1' }
const openUnpaid = { payment_status: 'unpaid', status: 'open', payment_intent: null, customer: null }
const expiredUnpaid = { payment_status: 'unpaid', status: 'expired', payment_intent: null, customer: null }

function booking(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    user_id: 'host',
    event_type_id: 'et-paid',
    status: 'pending',
    payment_status: 'pending',
    payment_id: `pay-${id}`,
    hold_expires_at: ahead(40),
    created_at: ago(30),
    start_time: '2026-11-01T15:00:00.000Z',
    end_time: '2026-11-01T15:30:00.000Z',
    duration_minutes: 30,
    attendee_name: 'Buyer',
    attendee_email: 'buyer@example.com',
    location: null,
    ...extra,
  }
}

function payment(bookingId: string) {
  return {
    id: `pay-${bookingId}`,
    user_id: 'host',
    booking_id: bookingId,
    status: 'pending',
    stripe_checkout_session_id: `cs_test_${bookingId}`,
    metadata: {},
  }
}

function seed(bookings: Array<Record<string, unknown>>) {
  db.current = new FakeSupabase({
    users: [{ id: 'host', email: 'host@example.com', name: 'Host', timezone: 'America/Chicago' }],
    event_types: [{ id: 'et-paid', user_id: 'host', name: 'Site build' }],
    bookings,
    payments: bookings.map((b) => payment(b.id as string)),
  })
}

function bookingRow(id: string) {
  return db.current.rows('bookings').find((b) => b.id === id)!
}

async function status(bookingId: string) {
  const url = new URL(`http://localhost:3000/api/bookings/${bookingId}/payment-status`)
  url.searchParams.set('session', `cs_test_${bookingId}`)
  const res = await GET(new NextRequest(url, { headers: { 'x-forwarded-for': '203.0.113.7' } }), {
    params: Promise.resolve({ id: bookingId }),
  })
  return (await res.json()) as { state: string }
}

beforeEach(() => {
  retrieveCheckoutSession.mockReset()
  expireCheckoutSession.mockReset()
  expireCheckoutSession.mockResolvedValue(true)
  finalizeBooking.mockReset()
  finalizeBooking.mockResolvedValue({ externalStatus: 'not_applicable', warnings: [] })
})

describe('payment status page when the webhook is missing', () => {
  it('confirms a paid booking from Stripe once ten seconds have passed', async () => {
    seed([booking('bk-1')])
    retrieveCheckoutSession.mockResolvedValue(paid)

    expect((await status('bk-1')).state).toBe('confirmed')
    expect(retrieveCheckoutSession).toHaveBeenCalledWith('cs_test_bk-1')
    expect(finalizeBooking).toHaveBeenCalledTimes(1)
    expect(bookingRow('bk-1')).toMatchObject({ status: 'confirmed', payment_status: 'succeeded', hold_expires_at: null })
    expect(db.current.rows('payments')[0]).toMatchObject({ status: 'succeeded', stripe_payment_intent_id: 'pi_1' })
  })

  it('reports confirmed on the next poll without finalizing twice', async () => {
    seed([booking('bk-1')])
    retrieveCheckoutSession.mockResolvedValue(paid)

    await status('bk-1')
    expect((await status('bk-1')).state).toBe('confirmed')
    expect(finalizeBooking).toHaveBeenCalledTimes(1)
  })

  it('leaves Stripe alone during the first ten seconds', async () => {
    seed([booking('bk-1', { created_at: ago(3) })])
    retrieveCheckoutSession.mockResolvedValue(paid)

    expect((await status('bk-1')).state).toBe('pending')
    expect(retrieveCheckoutSession).not.toHaveBeenCalled()
  })

  it('stays pending while the session is open and unpaid', async () => {
    seed([booking('bk-1')])
    retrieveCheckoutSession.mockResolvedValue(openUnpaid)

    expect((await status('bk-1')).state).toBe('pending')
    expect(bookingRow('bk-1').status).toBe('pending')
    expect(finalizeBooking).not.toHaveBeenCalled()
    expect(expireCheckoutSession).not.toHaveBeenCalled()
  })

  it('stays pending when Stripe cannot be read', async () => {
    seed([booking('bk-1')])
    retrieveCheckoutSession.mockResolvedValue(null)

    expect((await status('bk-1')).state).toBe('pending')
    expect(bookingRow('bk-1').status).toBe('pending')
    expect(finalizeBooking).not.toHaveBeenCalled()
  })

  it('stays pending when Stripe says the session completed but is not paid yet', async () => {
    seed([booking('bk-1')])
    retrieveCheckoutSession.mockResolvedValue({ ...paid, payment_status: 'unpaid' })

    expect((await status('bk-1')).state).toBe('pending')
    expect(bookingRow('bk-1').status).toBe('pending')
    expect(finalizeBooking).not.toHaveBeenCalled()
  })

  it('answers pending instead of failing when Stripe throws', async () => {
    seed([booking('bk-1')])
    retrieveCheckoutSession.mockRejectedValue(new Error('Stripe is down'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await GET(
      new NextRequest('http://localhost:3000/api/bookings/bk-1/payment-status?session=cs_test_bk-1', {
        headers: { 'x-forwarded-for': '203.0.113.7' },
      }),
      { params: Promise.resolve({ id: 'bk-1' }) }
    )
    errors.mockRestore()

    expect(res.status).toBe(200)
    expect((await res.json()).state).toBe('pending')
    expect(bookingRow('bk-1').status).toBe('pending')
  })

  it('reports confirmed when the booking was confirmed but sending the confirmation failed', async () => {
    seed([booking('bk-1')])
    retrieveCheckoutSession.mockResolvedValue(paid)
    finalizeBooking.mockRejectedValue(new Error('Email provider down'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})

    const state = (await status('bk-1')).state
    errors.mockRestore()

    expect(state).toBe('confirmed')
    expect(bookingRow('bk-1').status).toBe('confirmed')
  })

  it('reports released once Stripe says the session closed unpaid', async () => {
    seed([booking('bk-1')])
    retrieveCheckoutSession.mockResolvedValue(expiredUnpaid)

    expect((await status('bk-1')).state).toBe('released')
    expect(bookingRow('bk-1').status).toBe('cancelled')
  })
})

describe('hold sweep asks Stripe before letting a time go', () => {
  it('confirms a paid booking whose hold ran out instead of cancelling it', async () => {
    seed([booking('bk-paid', { hold_expires_at: ago(60) })])
    retrieveCheckoutSession.mockResolvedValue(paid)

    expect(await releaseExpiredHolds(db.current.asClient(), 'host')).toBe(0)
    expect(bookingRow('bk-paid').status).toBe('confirmed')
    expect(finalizeBooking).toHaveBeenCalledTimes(1)
  })

  it('cancels an unpaid booking whose session expired', async () => {
    seed([booking('bk-unpaid', { hold_expires_at: ago(60) })])
    retrieveCheckoutSession.mockResolvedValue(expiredUnpaid)

    expect(await releaseExpiredHolds(db.current.asClient(), 'host')).toBe(1)
    expect(bookingRow('bk-unpaid')).toMatchObject({ status: 'cancelled', payment_status: 'expired' })
    expect(db.current.rows('payments')[0].status).toBe('expired')
    expect(finalizeBooking).not.toHaveBeenCalled()
  })

  it('closes a session Stripe still has open before letting the time go', async () => {
    seed([booking('bk-open', { hold_expires_at: ago(60) })])
    retrieveCheckoutSession.mockResolvedValue(openUnpaid)

    expect(await releaseExpiredHolds(db.current.asClient(), 'host')).toBe(1)
    expect(expireCheckoutSession).toHaveBeenCalledWith('cs_test_bk-open')
    expect(bookingRow('bk-open').status).toBe('cancelled')
  })

  it('keeps the hold for another round when an open session cannot be closed', async () => {
    seed([booking('bk-open', { hold_expires_at: ago(60) })])
    retrieveCheckoutSession.mockResolvedValue(openUnpaid)
    expireCheckoutSession.mockResolvedValue(false)

    expect(await releaseExpiredHolds(db.current.asClient(), 'host')).toBe(0)
    expect(bookingRow('bk-open').status).toBe('pending')
  })

  it('lets the time go when Stripe cannot be read', async () => {
    seed([booking('bk-1', { hold_expires_at: ago(60) })])
    retrieveCheckoutSession.mockResolvedValue(null)

    expect(await releaseExpiredHolds(db.current.asClient(), 'host')).toBe(1)
    expect(bookingRow('bk-1').status).toBe('cancelled')
    expect(bookingRow('bk-1').cancellation_reason).toBe('Payment was not completed before the hold ran out')
  })

  it('does not ask Stripe about holds that are still live', async () => {
    seed([booking('bk-live')])

    expect(await releaseExpiredHolds(db.current.asClient(), 'host')).toBe(0)
    expect(retrieveCheckoutSession).not.toHaveBeenCalled()
  })
})
