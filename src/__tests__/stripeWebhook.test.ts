import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, verifyWebhookSignature, finalizeBooking } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  verifyWebhookSignature: vi.fn(),
  finalizeBooking: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/payments/stripe', () => ({
  stripe: {},
  verifyWebhookSignature,
}))
vi.mock('@/lib/booking/confirm', () => ({ finalizeBooking }))

import { NextRequest } from 'next/server'

type Handler = (request: NextRequest) => Promise<Response>
let POST: Handler

beforeAll(async () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test'
  POST = (await import('@/app/api/stripe/webhook/route')).POST
})

function seed() {
  return new FakeSupabase({
    users: [{ id: 'host', email: 'neelbvora@gmail.com', name: 'Neel', timezone: 'America/Chicago' }],
    event_types: [{ id: 'et-paid', user_id: 'host', name: 'Site build' }],
    bookings: [
      {
        id: 'bk-1',
        user_id: 'host',
        event_type_id: 'et-paid',
        status: 'pending',
        payment_status: 'pending',
        payment_id: 'pay-1',
        hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        start_time: '2026-10-01T15:00:00.000Z',
        end_time: '2026-10-01T15:30:00.000Z',
        duration_minutes: 30,
        attendee_name: 'Buyer',
        attendee_email: 'buyer@example.com',
        attendee_timezone: 'America/Chicago',
        notes: null,
      },
    ],
    payments: [
      { id: 'pay-1', user_id: 'host', booking_id: 'bk-1', status: 'pending', stripe_checkout_session_id: 'cs_test_1', metadata: {} },
    ],
  })
}

function send(event: Record<string, unknown>, signature = 'valid') {
  const body = JSON.stringify(event)
  return POST(
    new NextRequest('http://localhost:3000/api/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': signature, 'content-type': 'application/json' },
      body,
    })
  )
}

const completed = {
  id: 'evt_1',
  type: 'checkout.session.completed',
  data: {
    object: {
      id: 'cs_test_1',
      payment_status: 'paid',
      payment_intent: 'pi_1',
      customer: null,
      metadata: { booking_id: 'bk-1', payment_id: 'pay-1' },
    },
  },
}

describe('Stripe webhook', () => {
  beforeEach(() => {
    db.current = seed()
    finalizeBooking.mockReset()
    finalizeBooking.mockResolvedValue({ externalStatus: 'not_applicable', warnings: [] })
    verifyWebhookSignature.mockReset()
    verifyWebhookSignature.mockImplementation((payload: string, signature: string) =>
      signature === 'valid' ? JSON.parse(payload) : null
    )
  })

  it('rejects a bad signature before touching anything', async () => {
    const res = await send(completed, 'forged')

    expect(res.status).toBe(400)
    expect(db.current.rows('bookings')[0].status).toBe('pending')
    expect(finalizeBooking).not.toHaveBeenCalled()
  })

  it('confirms the booking and payment once the session is paid', async () => {
    const res = await send(completed)

    expect(res.status).toBe(200)
    const booking = db.current.rows('bookings')[0]
    expect(booking.status).toBe('confirmed')
    expect(booking.payment_status).toBe('succeeded')
    expect(booking.hold_expires_at).toBeNull()

    const payment = db.current.rows('payments')[0]
    expect(payment.status).toBe('succeeded')
    expect(payment.stripe_payment_intent_id).toBe('pi_1')
    expect(payment.completed_at).toBeTruthy()

    expect(finalizeBooking).toHaveBeenCalledTimes(1)
    expect(finalizeBooking.mock.calls[0][1].host.email).toBe('neelbvora@gmail.com')
    expect(finalizeBooking.mock.calls[0][1].eventTypeName).toBe('Site build')
  })

  it('does nothing the second time the same event arrives', async () => {
    expect((await send(completed)).status).toBe(200)
    expect((await send(completed)).status).toBe(200)

    expect(db.current.rows('bookings')).toHaveLength(1)
    expect(db.current.rows('bookings')[0].status).toBe('confirmed')
    expect(finalizeBooking).toHaveBeenCalledTimes(1)
  })

  it('does not confirm a session that completed unpaid', async () => {
    const res = await send({
      ...completed,
      data: { object: { ...completed.data.object, payment_status: 'unpaid' } },
    })

    expect(res.status).toBe(200)
    expect(db.current.rows('bookings')[0].status).toBe('pending')
    expect(finalizeBooking).not.toHaveBeenCalled()
  })

  it('releases the held time when the session expires', async () => {
    const res = await send({
      id: 'evt_2',
      type: 'checkout.session.expired',
      data: { object: { id: 'cs_test_1', metadata: { booking_id: 'bk-1', payment_id: 'pay-1' } } },
    })

    expect(res.status).toBe(200)
    const booking = db.current.rows('bookings')[0]
    expect(booking.status).toBe('cancelled')
    expect(booking.payment_status).toBe('expired')
    expect(booking.cancellation_reason).toBe('Checkout closed before payment')
    expect(db.current.rows('payments')[0].status).toBe('expired')
    expect(finalizeBooking).not.toHaveBeenCalled()
  })

  it('leaves a confirmed booking alone if an expiry arrives late', async () => {
    await send(completed)
    await send({
      id: 'evt_3',
      type: 'checkout.session.expired',
      data: { object: { id: 'cs_test_1', metadata: { booking_id: 'bk-1' } } },
    })

    expect(db.current.rows('bookings')[0].status).toBe('confirmed')
    expect(db.current.rows('payments')[0].status).toBe('succeeded')
  })

  it('records a declined card and keeps the hold so the buyer can retry', async () => {
    const res = await send({
      id: 'evt_4',
      type: 'payment_intent.payment_failed',
      data: {
        object: {
          id: 'pi_1',
          metadata: { booking_id: 'bk-1', payment_id: 'pay-1' },
          last_payment_error: { code: 'card_declined', decline_code: 'insufficient_funds', message: 'Your card has insufficient funds.' },
        },
      },
    })

    expect(res.status).toBe(200)
    const payment = db.current.rows('payments')[0]
    expect(payment.status).toBe('failed')
    expect(payment.stripe_payment_intent_id).toBe('pi_1')
    const metadata = payment.metadata as { failures: Array<Record<string, unknown>>; last_error: string }
    expect(metadata.last_error).toBe('Your card has insufficient funds.')
    expect(metadata.failures).toHaveLength(1)
    expect(metadata.failures[0]).toMatchObject({ code: 'card_declined', decline_code: 'insufficient_funds' })

    const booking = db.current.rows('bookings')[0]
    expect(booking.status).toBe('pending')
    expect(booking.payment_status).toBe('failed')
    expect(finalizeBooking).not.toHaveBeenCalled()
  })

  it('confirms after a decline once a later attempt pays', async () => {
    await send({
      id: 'evt_5',
      type: 'payment_intent.payment_failed',
      data: { object: { id: 'pi_1', metadata: { payment_id: 'pay-1' }, last_payment_error: { code: 'card_declined', message: 'Declined' } } },
    })
    await send(completed)

    expect(db.current.rows('bookings')[0].status).toBe('confirmed')
    expect(db.current.rows('payments')[0].status).toBe('succeeded')
    expect(finalizeBooking).toHaveBeenCalledTimes(1)
  })

  it('confirms from the signed booking id when the payment never got its session id', async () => {
    db.current.rows('payments')[0].stripe_checkout_session_id = null
    const res = await send(completed)

    expect(res.status).toBe(200)
    const booking = db.current.rows('bookings')[0]
    expect(booking.status).toBe('confirmed')
    expect(booking.payment_status).toBe('succeeded')
    expect(booking.hold_expires_at).toBeNull()
    const payment = db.current.rows('payments')[0]
    expect(payment.status).toBe('succeeded')
    expect(payment.stripe_checkout_session_id).toBe('cs_test_1')
    expect(payment.stripe_payment_intent_id).toBe('pi_1')
    expect(finalizeBooking).toHaveBeenCalledTimes(1)
  })

  it('records the payment after a decline when the payment never got its session id', async () => {
    db.current.rows('payments')[0].stripe_checkout_session_id = null
    await send({
      id: 'evt_6',
      type: 'payment_intent.payment_failed',
      data: { object: { id: 'pi_1', metadata: { payment_id: 'pay-1' }, last_payment_error: { code: 'card_declined', message: 'Declined' } } },
    })
    await send(completed)

    expect(db.current.rows('bookings')[0].status).toBe('confirmed')
    expect(db.current.rows('payments')[0].status).toBe('succeeded')
    expect(db.current.rows('payments')[0].stripe_checkout_session_id).toBe('cs_test_1')
    expect(finalizeBooking).toHaveBeenCalledTimes(1)
  })

})
