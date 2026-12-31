import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, createCheckoutSession, finalizeBooking } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  createCheckoutSession: vi.fn(),
  finalizeBooking: vi.fn(),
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
vi.mock('@/lib/email/transport', () => ({ deliverEmail: vi.fn(), emailConfigured: () => true }))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/bookings/route'
import { startPaidBooking } from '@/lib/payments/checkout'

const HOST = { id: 'host', email: 'host@example.com', name: 'Host', timezone: 'America/Chicago', username: 'svc', stripe_account_id: 'acct_test_1' }
const FREE = { id: '11111111-1111-4111-8111-111111111111', user_id: 'host', name: 'Intro call', is_active: true, duration_minutes: 30, is_paid: false, price_cents: null }
const PAID = { id: '22222222-2222-4222-8222-222222222222', user_id: 'host', name: 'Site build', is_active: true, duration_minutes: 30, is_paid: true, price_cents: 25000, currency: 'usd', deliverable: 'A site' }

function slot(daysAhead = 7, hour = 10) {
  const start = new Date()
  start.setDate(start.getDate() + daysAhead)
  start.setHours(hour, 0, 0, 0)
  const end = new Date(start.getTime() + 30 * 60_000)
  return { start, end }
}

// The same moment written as a clock time with a "UTC+99" suffix. JavaScript
// reads the suffix as 99 hours ahead of UTC; Postgres reads it differently.
function utcPlus99(moment: Date): string {
  const wall = new Date(moment.getTime() + 99 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')
  return `${wall} UTC+99`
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

describe('the times a new booking stores', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({ users: [HOST], event_types: [FREE, PAID] })
    createCheckoutSession.mockReset()
    createCheckoutSession.mockResolvedValue({ url: 'https://checkout.stripe.test/cs_test_1', sessionId: 'cs_test_1' })
    finalizeBooking.mockReset()
    finalizeBooking.mockResolvedValue({ externalStatus: 'not_applicable', warnings: [] })
  })

  it('checks that the sample suffix reads as the intended moment in JavaScript', () => {
    const { end } = slot()
    expect(new Date(utcPlus99(end)).toISOString()).toBe(end.toISOString())
    expect(utcPlus99(end)).not.toBe(end.toISOString())
  })

  it('stores a free booking as the checked times, not the strings sent', async () => {
    const { start, end } = slot()
    const res = await post({ eventTypeId: FREE.id, startTime: utcPlus99(start), endTime: utcPlus99(end) })

    expect(res.status).toBe(200)
    const booking = db.current.rows('bookings')[0]
    expect(booking.start_time).toBe(start.toISOString())
    expect(booking.end_time).toBe(end.toISOString())
    expect(booking.duration_minutes).toBe(30)
  })

  it('stores a paid booking held for Checkout as the checked times', async () => {
    const { start, end } = slot(8)
    const res = await post({ eventTypeId: PAID.id, startTime: utcPlus99(start), endTime: utcPlus99(end) })

    expect(res.status).toBe(200)
    const booking = db.current.rows('bookings')[0]
    expect(booking.status).toBe('pending')
    expect(booking.start_time).toBe(start.toISOString())
    expect(booking.end_time).toBe(end.toISOString())
  })

  it('stores ISO times when a paid hold is started with other date strings', async () => {
    const { start, end } = slot(9)
    const result = await startPaidBooking(db.current.asClient(), {
      host: { id: HOST.id, email: HOST.email, username: HOST.username, stripe_account_id: HOST.stripe_account_id },
      eventType: PAID,
      startTime: utcPlus99(start),
      endTime: utcPlus99(end),
      durationMinutes: 30,
      attendeeName: 'Buyer Person',
      attendeeEmail: 'buyer@example.com',
      baseUrl: 'http://localhost:3000',
    })

    expect(result.ok).toBe(true)
    const booking = db.current.rows('bookings')[0]
    expect(booking.start_time).toBe(start.toISOString())
    expect(booking.end_time).toBe(end.toISOString())
  })
})
