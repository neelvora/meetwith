import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, sendWebhook, getServerSession } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  sendWebhook: vi.fn(),
  getServerSession: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/lib/calendar/googleClient', () => ({ getFreeBusy: vi.fn(), createCalendarEvent: vi.fn() }))
vi.mock('@/lib/email/transport', () => ({ deliverEmail: vi.fn(), emailConfigured: () => true }))
vi.mock('@/lib/webhooks', () => ({ sendWebhook, buildBookingCreatedPayload: vi.fn(() => ({})) }))
vi.mock('@/lib/turnstile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/turnstile')>()),
  verifyTurnstile: vi.fn(async (token: unknown) =>
    token === 'token' ? { ok: true, errorCodes: [] } : { ok: false, errorCodes: ['invalid-input-response'] }
  ),
}))

import { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/bookings/recurring/route'

const FREE_ID = '11111111-1111-4111-8111-111111111111'
const PAID_ID = '22222222-2222-4222-8222-222222222222'
const FOREIGN_ID = '33333333-3333-4333-8333-333333333333'
const SINGLE_ID = '44444444-4444-4444-8444-444444444444'

const allDay = (userId: string) =>
  [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `${userId}-rule-${weekday}`, user_id: userId, name: 'Default', weekday, start_time: '00:00', end_time: '23:59', is_active: true,
  }))

let ipCounter = 0
function post(body: Record<string, unknown>) {
  ipCounter++
  return POST(
    new NextRequest('http://localhost:3000/api/bookings/recurring', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${ipCounter}` },
      body: JSON.stringify(body),
    })
  )
}

function series(overrides: Record<string, unknown> = {}, { daysAhead = 7, minutes = 30 } = {}) {
  const start = new Date(Date.now() + daysAhead * 86_400_000)
  start.setUTCHours(15, 0, 0, 0)
  const end = new Date(start.getTime() + minutes * 60_000)
  return {
    username: 'svc',
    eventTypeId: FREE_ID,
    recurrence: { type: 'weekly', endType: 'count', count: 3 },
    firstSlotStart: start.toISOString(),
    firstSlotEnd: end.toISOString(),
    attendeeName: 'Visitor',
    attendeeEmail: 'visitor@example.com',
    attendeeTimezone: 'America/Chicago',
    'cf-turnstile-response': 'token',
    ...overrides,
  }
}

function expectNothingBooked() {
  expect(db.current.rows('bookings')).toHaveLength(0)
  expect(db.current.rows('booking_series')).toHaveLength(0)
  expect(sendWebhook).not.toHaveBeenCalled()
}

describe('booking a recurring series', () => {
  beforeEach(() => {
    sendWebhook.mockReset()
    sendWebhook.mockResolvedValue(undefined)
    db.current = new FakeSupabase({
      users: [
        { id: 'host', username: 'svc', name: 'Host', email: 'host@example.com', timezone: 'America/Chicago' },
        { id: 'other', username: 'them', name: 'Other', email: 'other@example.com', timezone: 'America/Chicago' },
      ],
      event_types: [
        { id: FREE_ID, user_id: 'host', name: 'Intro call', is_active: true, is_recurring: true, is_paid: false, duration_minutes: 30 },
        { id: PAID_ID, user_id: 'host', name: 'Site build', is_active: true, is_recurring: true, is_paid: true, price_cents: 25000, currency: 'usd', duration_minutes: 30 },
        { id: FOREIGN_ID, user_id: 'other', name: 'Their call', is_active: true, is_recurring: true, is_paid: false, duration_minutes: 30 },
        { id: SINGLE_ID, user_id: 'host', name: 'One-off call', is_active: true, is_recurring: false, is_paid: false, duration_minutes: 30 },
      ],
      availability_rules: [...allDay('host'), ...allDay('other')],
    })
  })

  it('books a weekly series of three for a visitor who passed the bot check', async () => {
    const res = await post(series())

    expect(res.status).toBe(200)
    expect(db.current.rows('booking_series')).toHaveLength(1)
    const bookings = db.current.rows('bookings')
    expect(bookings).toHaveLength(3)
    expect(bookings.every((b) => b.status === 'confirmed' && b.user_id === 'host')).toBe(true)
  })

  it.each([
    ['no bot check token', { 'cf-turnstile-response': undefined }],
    ['a bot check token that fails', { 'cf-turnstile-response': 'bad' }],
  ])('refuses %s with 403 and books nothing', async (_label, overrides) => {
    const res = await post(series(overrides))
    expect(res.status).toBe(403)
    expectNothingBooked()
  })

  it.each([
    ['no username', series({ username: undefined })],
    ['an email that is not an address', series({ attendeeEmail: 'not-an-email' })],
    ['a name with markup', series({ attendeeName: '<b>Visitor</b>' })],
    ['notes over 2000 characters', series({ notes: 'x'.repeat(2001) })],
    ['a meeting that fills the working day', series({}, { minutes: 8 * 60 })],
    ['a length that differs from the service', series({}, { minutes: 60 })],
    ['a start off the quarter hour', series({ firstSlotStart: new Date(Date.parse(series().firstSlotStart) + 7 * 60_000).toISOString(), firstSlotEnd: new Date(Date.parse(series().firstSlotEnd) + 7 * 60_000).toISOString() })],
    ['a daily series of 52 meetings', series({ recurrence: { type: 'daily', endType: 'count', count: 52 } })],
    ['13 weekly meetings', series({ recurrence: { type: 'weekly', endType: 'count', count: 13 } })],
    ['a count that is not a whole number', series({ recurrence: { type: 'weekly', endType: 'count', count: 2.5 } })],
    ['a weekday that is not a whole number', series({ recurrence: { type: 'weekly', days: [1.5], endType: 'count', count: 3 } })],
    ['meetings past the 90 day booking window', series({ recurrence: { type: 'weekly', endType: 'count', count: 12 } }, { daysAhead: 60 })],
  ])('refuses %s with 400 and books nothing', async (_label, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expectNothingBooked()
  })

  it("refuses another host's service on this host's page", async () => {
    const res = await post(series({ eventTypeId: FOREIGN_ID }))
    expect(res.status).toBe(404)
    expectNothingBooked()
  })

  it('refuses a service the host has not set to repeat and books nothing', async () => {
    const res = await post(series({ eventTypeId: SINGLE_ID }))
    expect(res.status).toBe(404)
    expectNothingBooked()
  })

  it('refuses a service with no repeat setting at all and books nothing', async () => {
    delete db.current.rows('event_types').find((row) => row.id === SINGLE_ID)!.is_recurring
    const res = await post(series({ eventTypeId: SINGLE_ID }))
    expect(res.status).toBe(404)
    expectNothingBooked()
  })

  it('refuses a paid service with a plain message and books nothing', async () => {
    const res = await post(series({ eventTypeId: PAID_ID }))

    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Paid services cannot be booked as a repeating series. Please book a single time.')
    expectNothingBooked()
  })
})

describe('reading a recurring series', () => {
  beforeEach(() => {
    getServerSession.mockReset()
    db.current = new FakeSupabase({
      booking_series: [{ id: 'series-1', user_id: 'host', attendee_name: 'Visitor', attendee_email: 'visitor@example.com', status: 'active' }],
      bookings: [
        { id: 'b1', user_id: 'host', series_id: 'series-1', start_time: '2030-01-07T15:00:00.000Z', end_time: '2030-01-07T15:30:00.000Z', status: 'confirmed', cancellation_token: 'cancel-secret' },
      ],
    })
  })

  function get(seriesId = 'series-1') {
    return GET(new NextRequest(`http://localhost:3000/api/bookings/recurring?seriesId=${seriesId}`))
  }

  it('refuses a caller who is not signed in', async () => {
    getServerSession.mockResolvedValue(null)
    const res = await get()
    expect(res.status).toBe(401)
    expect(JSON.stringify(await res.json())).not.toContain('visitor@example.com')
  })

  it('refuses a signed-in host who does not own the series', async () => {
    getServerSession.mockResolvedValue({ user: { id: 'other', email: 'other@example.com' } })
    const res = await get()
    expect(res.status).toBe(404)
    expect(JSON.stringify(await res.json())).not.toContain('visitor@example.com')
  })

  it('returns the series and its bookings to the host who owns it', async () => {
    getServerSession.mockResolvedValue({ user: { id: 'host', email: 'host@example.com' } })
    const res = await get()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.series.id).toBe('series-1')
    expect(body.bookings.map((b: { id: string }) => b.id)).toEqual(['b1'])
  })
})
