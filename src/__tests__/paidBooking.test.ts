import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, createCheckoutSession, finalizeBooking, deliverEmail } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  createCheckoutSession: vi.fn(),
  finalizeBooking: vi.fn(),
  deliverEmail: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/turnstile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/turnstile')>()),
  verifyTurnstile: vi.fn().mockResolvedValue({ ok: true, errorCodes: [] }),
}))
vi.mock('@/lib/calendar/googleClient', () => ({
  getFreeBusy: vi.fn().mockResolvedValue({ calendars: { primary: { busy: [] } } }),
  createCalendarEvent: vi.fn(),
}))
vi.mock('@/lib/availability/defaults', () => ({
  ensureAvailabilityRules: vi.fn().mockImplementation(async () =>
    [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      id: `rule-${weekday}`,
      user_id: 'host',
      name: 'Default',
      weekday,
      start_time: '00:00',
      end_time: '23:59',
      is_active: true,
      created_at: '',
    }))
  ),
}))
vi.mock('@/lib/payments/stripe', () => ({
  stripe: {},
  createCheckoutSession,
  expireCheckoutSession: vi.fn(),
}))
vi.mock('@/lib/booking/confirm', () => ({ finalizeBooking }))
vi.mock('@/lib/email/transport', () => ({ deliverEmail, emailConfigured: () => true }))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/bookings/route'
import { startPaidBooking } from '@/lib/payments/checkout'

const HOST = { id: 'host', email: 'neelbvora@gmail.com', name: 'Neel', timezone: 'America/Chicago', username: 'svc', stripe_account_id: null }
const FREE = { id: '11111111-1111-4111-8111-111111111111', user_id: 'host', name: 'Intro call', is_active: true, duration_minutes: 30, is_paid: false, price_cents: null }
const PAID = { id: '22222222-2222-4222-8222-222222222222', user_id: 'host', name: 'Site build', is_active: true, duration_minutes: 30, is_paid: true, price_cents: 25000, currency: 'usd', deliverable: 'A site' }

function slot(daysAhead = 7, hour = 10) {
  const start = new Date()
  start.setDate(start.getDate() + daysAhead)
  start.setHours(hour, 0, 0, 0)
  const end = new Date(start.getTime() + 30 * 60_000)
  return { startTime: start.toISOString(), endTime: end.toISOString() }
}

let ipCounter = 0
function post(body: Record<string, unknown>) {
  ipCounter++
  return POST(
    new NextRequest('http://localhost:3000/api/bookings', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        host: 'localhost:3000',
        'x-forwarded-for': `203.0.113.${ipCounter}`,
      },
      body: JSON.stringify({
        username: 'svc',
        attendeeName: 'Buyer Person',
        attendeeEmail: 'buyer@example.com',
        attendeeTimezone: 'America/Chicago',
        'cf-turnstile-response': 'token',
        ...body,
      }),
    })
  )
}

describe('booking a free or paid event type', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({ users: [HOST], event_types: [FREE, PAID] })
    createCheckoutSession.mockReset()
    createCheckoutSession.mockResolvedValue({ url: 'https://checkout.stripe.test/cs_test_1', sessionId: 'cs_test_1' })
    finalizeBooking.mockReset()
    finalizeBooking.mockResolvedValue({ externalStatus: 'not_applicable', warnings: [] })
    deliverEmail.mockReset()
    deliverEmail.mockResolvedValue({ error: null })
  })

  it('sends no email for a paid booking that is still waiting on payment', async () => {
    const res = await post({ eventTypeId: PAID.id, ...slot(8) })
    expect(res.status).toBe(200)
    expect((await res.json()).paymentPending).toBe(true)
    expect(db.current.rows('bookings')[0].status).toBe('pending')
    expect(finalizeBooking).not.toHaveBeenCalled()
    expect(deliverEmail).not.toHaveBeenCalled()
  })

  it('confirms a free event type on the spot with no Stripe call', async () => {
    const res = await post({ eventTypeId: FREE.id, ...slot() })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.checkoutUrl).toBeUndefined()
    expect(createCheckoutSession).not.toHaveBeenCalled()
    expect(finalizeBooking).toHaveBeenCalledTimes(1)

    const booking = db.current.rows('bookings')[0]
    expect(booking.status).toBe('confirmed')
    expect(booking.hold_expires_at).toBeUndefined()
    expect(db.current.rows('payments')).toHaveLength(0)
  })

  it('hands the free booker the location the confirmation email names', async () => {
    finalizeBooking.mockResolvedValue({ externalStatus: 'not_applicable', warnings: [], location: 'Phone call (512-555-0100)' })
    const res = await post({ eventTypeId: FREE.id, ...slot() })
    expect(res.status).toBe(200)
    expect((await res.json()).location).toBe('Phone call (512-555-0100)')
  })

  it('holds the time and sends a paid event type to Checkout without confirming', async () => {
    const times = slot()
    const res = await post({ eventTypeId: PAID.id, ...times })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.checkoutUrl).toBe('https://checkout.stripe.test/cs_test_1')
    expect(body.paymentPending).toBe(true)
    expect(finalizeBooking).not.toHaveBeenCalled()

    const booking = db.current.rows('bookings')[0]
    expect(booking.status).toBe('pending')
    expect(booking.payment_status).toBe('pending')
    expect(new Date(booking.hold_expires_at as string).getTime()).toBeGreaterThan(Date.now() + 29 * 60_000)

    const payment = db.current.rows('payments')[0]
    expect(payment).toMatchObject({
      booking_id: booking.id,
      amount_cents: 25000,
      status: 'pending',
      stripe_checkout_session_id: 'cs_test_1',
      payer_email: 'buyer@example.com',
    })
    expect(booking.payment_id).toBe(payment.id)

    const call = createCheckoutSession.mock.calls[0][0]
    expect(call.priceInCents).toBe(25000)
    expect(call.bookingId).toBe(booking.id)
    expect(call.paymentId).toBe(payment.id)
    expect(call.hostStripeAccountId).toBeNull()
    expect(call.successUrl).toBe(`http://localhost:3000/svc/paid/${booking.id}?session={CHECKOUT_SESSION_ID}`)
    expect(call.cancelUrl).toContain(`/api/stripe/checkout/cancel?booking=${booking.id}`)
  })

  it('refuses a second booking on a held time', async () => {
    const times = slot(7, 11)
    const first = await post({ eventTypeId: PAID.id, ...times })
    expect(first.status).toBe(200)

    const second = await post({ eventTypeId: FREE.id, ...times })
    expect(second.status).toBe(409)
    expect(db.current.rows('bookings')).toHaveLength(1)
  })

  it('lets go of the hold when Checkout cannot be started', async () => {
    createCheckoutSession.mockResolvedValue(null)

    const res = await post({ eventTypeId: PAID.id, ...slot(7, 12) })

    expect(res.status).toBe(502)
    expect(db.current.rows('bookings')[0].status).toBe('cancelled')
    expect(db.current.rows('payments')[0].status).toBe('expired')
  })

  it('refuses a paid booking for a host who cannot receive payments', async () => {
    db.current = new FakeSupabase({
      users: [{ ...HOST, email: 'someone-else@example.com', stripe_account_id: null }],
      event_types: [PAID],
    })

    const res = await post({ eventTypeId: PAID.id, ...slot(7, 13) })

    expect(res.status).toBe(503)
    expect(db.current.rows('bookings')).toHaveLength(0)
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('pays a host with a connected account through Connect', async () => {
    db.current = new FakeSupabase({
      users: [{ ...HOST, email: 'someone-else@example.com', stripe_account_id: 'acct_123' }],
      event_types: [PAID],
    })

    const res = await post({ eventTypeId: PAID.id, ...slot(7, 14) })

    expect(res.status).toBe(200)
    expect(createCheckoutSession.mock.calls[0][0].hostStripeAccountId).toBe('acct_123')
  })
})

describe('which service a booking is for', () => {
  const OTHER_HOST = { ...HOST, id: 'other', email: 'other@example.com', username: 'them' }
  const THEIR_FREE = { ...FREE, id: '33333333-3333-4333-8333-333333333333', user_id: 'other' }
  const RETIRED_FREE = { ...FREE, id: '44444444-4444-4444-8444-444444444444', is_active: false }

  beforeEach(() => {
    // This host only sells the paid service
    db.current = new FakeSupabase({ users: [HOST, OTHER_HOST], event_types: [PAID, THEIR_FREE, RETIRED_FREE] })
    createCheckoutSession.mockReset()
    createCheckoutSession.mockResolvedValue({ url: 'https://checkout.stripe.test/cs_test_4', sessionId: 'cs_test_4' })
    finalizeBooking.mockReset()
    finalizeBooking.mockResolvedValue({ externalStatus: 'not_applicable', warnings: [] })
  })

  it.each([
    ['no service at all', {}, 400],
    ["another host's free service", { eventTypeId: THEIR_FREE.id }, 404],
    ['a service the host turned off', { eventTypeId: RETIRED_FREE.id }, 404],
  ])('refuses %s instead of confirming a free booking', async (_label, service, status) => {
    const res = await post({ ...service, ...slot(11, 10) })

    expect(res.status).toBe(status)
    expect(db.current.rows('bookings')).toHaveLength(0)
    expect(finalizeBooking).not.toHaveBeenCalled()
  })

  it.each([
    ['two hours on a 30 minute paid service', 120],
    ['15 minutes on a 30 minute paid service', 15],
  ])('refuses %s', async (_label, minutes) => {
    const { startTime } = slot(11, 12)
    const endTime = new Date(Date.parse(startTime) + minutes * 60_000).toISOString()
    const res = await post({ eventTypeId: PAID.id, startTime, endTime })

    expect(res.status).toBe(400)
    expect(db.current.rows('bookings')).toHaveLength(0)
    expect(createCheckoutSession).not.toHaveBeenCalled()
  })

  it('still sends the paid service to Checkout', async () => {
    const res = await post({ eventTypeId: PAID.id, ...slot(11, 11) })

    expect(res.status).toBe(200)
    expect((await res.json()).paymentPending).toBe(true)
    expect(db.current.rows('bookings')[0].status).toBe('pending')
  })
})

describe('intake answers on a booking request', () => {
  const answers = [
    { question: 'What do you need?', answer: 'A new site' },
    { question: 'When do you want it?', answer: 'This month' },
  ]

  beforeEach(() => {
    db.current = new FakeSupabase({ users: [HOST], event_types: [FREE, PAID] })
    createCheckoutSession.mockReset()
    createCheckoutSession.mockResolvedValue({ url: 'https://checkout.stripe.test/cs_test_2', sessionId: 'cs_test_2' })
    finalizeBooking.mockReset()
    finalizeBooking.mockResolvedValue({ externalStatus: 'not_applicable', warnings: [] })
  })

  it('stores the answers on a free booking', async () => {
    const res = await post({ eventTypeId: FREE.id, ...slot(9, 10), intakeAnswers: answers })
    expect(res.status).toBe(200)
    expect(db.current.rows('bookings')[0].intake_answers).toEqual(answers)
  })

  it('stores the answers on a held paid booking', async () => {
    const res = await post({ eventTypeId: PAID.id, ...slot(9, 11), intakeAnswers: answers })
    expect(res.status).toBe(200)
    const booking = db.current.rows('bookings')[0]
    expect(booking.status).toBe('pending')
    expect(booking.intake_answers).toEqual(answers)
  })

  it('stores nothing when the visitor skipped the questions', async () => {
    const res = await post({ eventTypeId: FREE.id, ...slot(9, 12) })
    expect(res.status).toBe(200)
    expect(db.current.rows('bookings')[0].intake_answers).toBeUndefined()
  })

  it('keeps answers whose text has angle brackets, as the owner wrote them', async () => {
    const owned = [{ question: 'What is your budget <roughly>?', answer: 'Budget < $500 and > $100' }]
    const res = await post({ eventTypeId: FREE.id, ...slot(9, 14), intakeAnswers: owned })
    expect(res.status).toBe(200)
    expect(db.current.rows('bookings')[0].intake_answers).toEqual(owned)
  })

  it.each([
    ['not a list', 'A new site'],
    ['an entry without an answer', [{ question: 'What do you need?' }]],
    ['an answer that is too long', [{ question: 'What do you need?', answer: 'x'.repeat(201) }]],
    ['more than ten answers', Array.from({ length: 11 }, () => ({ question: 'Q', answer: 'A' }))],
  ])('rejects %s with 400', async (_label, intakeAnswers) => {
    const res = await post({ eventTypeId: FREE.id, ...slot(9, 13), intakeAnswers })
    expect(res.status).toBe(400)
    expect(db.current.rows('bookings')).toHaveLength(0)
  })
})

describe('a short link code on a booking request', () => {
  const LINKS = [
    { id: 'link-1', user_id: 'host', code: 'card2345', label: 'Market table', is_active: true },
    { id: 'link-2', user_id: 'host', code: 'past2345', label: 'Old flyer', is_active: false },
    { id: 'link-3', user_id: 'someone-else', code: 'them2345', label: 'Not theirs', is_active: true },
  ]

  beforeEach(() => {
    db.current = new FakeSupabase({ users: [HOST], event_types: [FREE, PAID], short_links: LINKS })
    createCheckoutSession.mockReset()
    createCheckoutSession.mockResolvedValue({ url: 'https://checkout.stripe.test/cs_test_3', sessionId: 'cs_test_3' })
    finalizeBooking.mockReset()
    finalizeBooking.mockResolvedValue({ externalStatus: 'not_applicable', warnings: [] })
  })

  it('stores the code of an active link on a free booking', async () => {
    const res = await post({ eventTypeId: FREE.id, ...slot(10, 10), linkCode: 'card2345' })
    expect(res.status).toBe(200)
    expect(db.current.rows('bookings')[0].link_code).toBe('card2345')
  })

  it('stores the code of an active link on a held paid booking', async () => {
    const res = await post({ eventTypeId: PAID.id, ...slot(10, 11), linkCode: 'card2345' })
    expect(res.status).toBe(200)
    const booking = db.current.rows('bookings')[0]
    expect(booking.status).toBe('pending')
    expect(booking.link_code).toBe('card2345')
  })

  it.each([
    ['a code no link has', 'zzzz2345'],
    ['a turned off link', 'past2345'],
    ["another owner's link", 'them2345'],
  ])('stores no code for %s and still books', async (_label, linkCode) => {
    const res = await post({ eventTypeId: FREE.id, ...slot(10, 12), linkCode })
    expect(res.status).toBe(200)
    expect(db.current.rows('bookings')[0].link_code ?? null).toBeNull()
  })

  it.each([
    ['characters outside the code alphabet', 'abc123'],
    ['more than 16 characters', 'a'.repeat(17)],
    ['a number', 12345678],
  ])('rejects a link code with %s', async (_label, linkCode) => {
    const res = await post({ eventTypeId: FREE.id, ...slot(10, 13), linkCode })
    expect(res.status).toBe(400)
    expect(db.current.rows('bookings')).toHaveLength(0)
  })
})

describe('startPaidBooking directly', () => {
  it('holds the time and reaches no email on the way to Checkout', async () => {
    db.current = new FakeSupabase({ users: [HOST], event_types: [PAID] })
    deliverEmail.mockReset()
    finalizeBooking.mockReset()
    createCheckoutSession.mockReset()
    createCheckoutSession.mockResolvedValue({ url: 'https://checkout.stripe.test/cs_test_9', sessionId: 'cs_test_9' })
    const times = slot(9, 9)

    const result = await startPaidBooking(db.current.asClient(), {
      host: HOST,
      eventType: PAID,
      startTime: times.startTime,
      endTime: times.endTime,
      durationMinutes: 30,
      attendeeName: 'Buyer',
      attendeeEmail: 'buyer@example.com',
      baseUrl: 'http://localhost:3000',
    })

    expect(result.ok).toBe(true)
    expect(db.current.rows('bookings')[0].status).toBe('pending')
    expect(finalizeBooking).not.toHaveBeenCalled()
    expect(deliverEmail).not.toHaveBeenCalled()
  })

  it('reports a double booking as 409 and stores nothing', async () => {
    const times = slot(8, 9)
    db.current = new FakeSupabase({
      users: [HOST],
      bookings: [{ id: 'taken', user_id: 'host', status: 'confirmed', start_time: times.startTime, end_time: times.endTime }],
    })

    const result = await startPaidBooking(db.current.asClient(), {
      host: HOST,
      eventType: PAID,
      startTime: times.startTime,
      endTime: times.endTime,
      durationMinutes: 30,
      attendeeName: 'Buyer',
      attendeeEmail: 'buyer@example.com',
      baseUrl: 'http://localhost:3000',
    })

    expect(result).toEqual({ ok: false, status: 409, error: 'This time was just taken. Please pick another one.' })
    expect(db.current.rows('bookings')).toHaveLength(1)
    expect(db.current.rows('payments')).toHaveLength(0)
  })
})
