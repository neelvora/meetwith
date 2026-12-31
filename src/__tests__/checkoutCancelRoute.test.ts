import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase, type Row } from './helpers/fakeSupabase'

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
import { GET } from '@/app/api/stripe/checkout/cancel/route'

const paid = { payment_status: 'paid', status: 'complete', payment_intent: 'pi_1', customer: 'cus_1' }
const openUnpaid = { payment_status: 'unpaid', status: 'open', payment_intent: null, customer: null }

function seed(booking: Row = {}) {
  db.current = new FakeSupabase({
    users: [{ id: 'host', username: 'svc', email: 'host@example.com', name: 'Host', timezone: 'America/Chicago' }],
    event_types: [{ id: 'et-paid', user_id: 'host', name: 'Site build' }],
    bookings: [{
      id: 'bk-1',
      user_id: 'host',
      event_type_id: 'et-paid',
      status: 'pending',
      payment_status: 'pending',
      payment_id: 'pay-1',
      hold_expires_at: new Date(Date.now() + 40 * 60_000).toISOString(),
      start_time: '2030-03-04T16:00:00.000Z',
      end_time: '2030-03-04T16:30:00.000Z',
      attendee_name: 'Buyer',
      attendee_email: 'buyer@example.com',
      ...booking,
    }],
    payments: [{
      id: 'pay-1',
      user_id: 'host',
      booking_id: 'bk-1',
      status: 'pending',
      stripe_checkout_session_id: 'cs_test_1',
      metadata: {},
    }],
  })
}

async function cancel(session = 'cs_test_1') {
  const url = new URL('http://localhost:3000/api/stripe/checkout/cancel')
  url.searchParams.set('booking', 'bk-1')
  url.searchParams.set('session', session)
  const res = await GET(new NextRequest(url))
  return new URL(res.headers.get('location')!)
}

const booking = () => db.current.rows('bookings')[0]
const payment = () => db.current.rows('payments')[0]

describe('leaving Checkout through its back link', () => {
  beforeEach(() => {
    retrieveCheckoutSession.mockReset()
    expireCheckoutSession.mockReset()
    finalizeBooking.mockReset()
    finalizeBooking.mockResolvedValue({ warnings: [] })
  })

  it('keeps and confirms a booking that was paid before the webhook landed', async () => {
    seed()
    retrieveCheckoutSession.mockResolvedValue(paid)
    expireCheckoutSession.mockResolvedValue(false)

    const to = await cancel()

    expect(booking().status).toBe('confirmed')
    expect(booking().payment_status).toBe('succeeded')
    expect(payment().status).toBe('succeeded')
    expect(expireCheckoutSession).not.toHaveBeenCalled()
    expect(to.pathname).toBe('/svc/paid/bk-1')
    expect(to.searchParams.get('session')).toBe('cs_test_1')
  })

  it('leaves a booking the webhook already confirmed alone', async () => {
    seed({ status: 'confirmed', payment_status: 'succeeded', hold_expires_at: null })

    const to = await cancel()

    expect(booking().status).toBe('confirmed')
    expect(expireCheckoutSession).not.toHaveBeenCalled()
    expect(to.pathname).toBe('/svc/paid/bk-1')
  })

  it('releases the time once Stripe closes an unpaid session', async () => {
    seed()
    retrieveCheckoutSession.mockResolvedValue(openUnpaid)
    expireCheckoutSession.mockResolvedValue(true)

    const to = await cancel()

    expect(expireCheckoutSession).toHaveBeenCalledWith('cs_test_1')
    expect(booking().status).toBe('cancelled')
    expect(booking().cancellation_reason).toBe('Visitor left Checkout before paying')
    expect(payment().status).toBe('expired')
    expect(to.pathname).toBe('/svc')
    expect(to.searchParams.get('payment')).toBe('cancelled')
  })

  it('keeps the hold when Stripe would not close the session', async () => {
    seed()
    retrieveCheckoutSession.mockResolvedValue(openUnpaid)
    expireCheckoutSession.mockResolvedValue(false)

    const to = await cancel()

    expect(booking().status).toBe('pending')
    expect(payment().status).toBe('pending')
    expect(to.pathname).toBe('/svc/paid/bk-1')
  })

  it('keeps the hold when Stripe cannot be read', async () => {
    seed()
    retrieveCheckoutSession.mockResolvedValue(null)
    expireCheckoutSession.mockResolvedValue(false)

    const to = await cancel()

    expect(booking().status).toBe('pending')
    expect(payment().status).toBe('pending')
    expect(to.pathname).toBe('/svc/paid/bk-1')
  })

  it('does nothing for a session that is not this booking', async () => {
    seed()

    const to = await cancel('cs_test_other')

    expect(booking().status).toBe('pending')
    expect(retrieveCheckoutSession).not.toHaveBeenCalled()
    expect(expireCheckoutSession).not.toHaveBeenCalled()
    expect(to.pathname).toBe('/')
  })
})
