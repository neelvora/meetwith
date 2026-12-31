import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { FakeSupabase, type Row } from './helpers/fakeSupabase'

const { db, sendRescheduleEmails, getFreeBusy } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  sendRescheduleEmails: vi.fn(),
  getFreeBusy: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/email', () => ({ sendRescheduleEmails }))
vi.mock('@/lib/booking/holds', () => ({
  releaseExpiredHolds: vi.fn().mockResolvedValue(0),
  fetchBookedPeriods: vi.fn().mockResolvedValue([]),
}))
vi.mock('@/lib/calendar/googleClient', () => ({
  getFreeBusy,
  createCalendarEvent: vi.fn(),
  deleteCalendarEvent: vi.fn(),
  updateCalendarEvent: vi.fn(),
}))
vi.mock('@/lib/webhooks', () => ({
  sendWebhook: vi.fn().mockResolvedValue(undefined),
  buildBookingRescheduledPayload: vi.fn().mockReturnValue({}),
}))

import { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/bookings/reschedule/route'

// Friday 2030-03-01, before daylight saving, so Chicago is UTC-6.
// The meeting is Monday 2030-03-04 10:00 to 10:30 in Chicago.
const NOW = '2030-03-01T12:00:00.000Z'
const START = '2030-03-04T16:00:00.000Z'
const END = '2030-03-04T16:30:00.000Z'

let ip = 0

function seed(booking: Row = {}, extra: Record<string, Row[]> = {}) {
  db.current = new FakeSupabase({
    users: [{ id: 'host', username: 'svc', name: 'Host', email: 'host@example.com', timezone: 'America/Chicago', business_name: null }],
    event_types: [{ id: 'svc-1', user_id: 'host', name: 'Intro call', duration_minutes: 30, location_type: null }],
    availability_rules: [1, 2, 3, 4, 5].map((weekday) => ({
      id: `rule-${weekday}`, user_id: 'host', weekday, start_time: '09:00', end_time: '17:00', is_active: true,
    })),
    bookings: [
      {
        id: 'bk-1',
        user_id: 'host',
        event_type_id: 'svc-1',
        status: 'confirmed',
        reschedule_token: 'tok-1',
        reschedule_count: 0,
        start_time: START,
        end_time: END,
        duration_minutes: 30,
        attendee_name: 'Pat Visitor',
        attendee_email: 'pat@example.com',
        location: null,
        external_event_id: null,
        ...booking,
      },
    ],
    ...extra,
  })
}

function reschedule(newStartTime: string, newEndTime: string) {
  ip++
  return POST(
    new NextRequest('http://localhost:3000/api/bookings/reschedule', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${ip}` },
      body: JSON.stringify({ token: 'tok-1', newStartTime, newEndTime }),
    })
  )
}

function lookup() {
  ip++
  return GET(
    new NextRequest('http://localhost:3000/api/bookings/reschedule?token=tok-1', {
      headers: { 'x-forwarded-for': `198.51.100.${ip}` },
    })
  )
}

function stored() {
  const row = db.current.rows('bookings')[0]
  return { start: row.start_time, end: row.end_time, count: row.reschedule_count }
}

describe('rescheduling a booking', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    sendRescheduleEmails.mockReset()
    sendRescheduleEmails.mockResolvedValue({ attendeeEmail: true, hostEmail: true })
    getFreeBusy.mockReset()
    getFreeBusy.mockResolvedValue({ calendars: { primary: { busy: [] } } })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('moves a confirmed meeting to a free time of the same length', async () => {
    seed()
    // Tuesday 10:00 to 10:30
    const res = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z')

    expect(res.status).toBe(200)
    expect(stored()).toEqual({ start: '2030-03-05T16:00:00.000Z', end: '2030-03-05T16:30:00.000Z', count: 1 })
  })

  it('refuses a new time longer than the service', async () => {
    seed()
    // Tuesday 09:00 to 17:00, the whole day for a 30 minute service
    const res = await reschedule('2030-03-05T15:00:00.000Z', '2030-03-05T23:00:00.000Z')

    expect(res.status).toBe(400)
    expect(stored()).toEqual({ start: START, end: END, count: 0 })
    expect(sendRescheduleEmails).not.toHaveBeenCalled()
  })

  it('refuses a new time that spans several days', async () => {
    seed()
    // Monday 09:00 to Friday 17:00
    const res = await reschedule('2030-03-04T15:00:00.000Z', '2030-03-08T23:00:00.000Z')

    expect(res.status).toBe(400)
    expect(stored()).toEqual({ start: START, end: END, count: 0 })
  })

  it('keeps the original length when the booking has no service', async () => {
    seed({ event_type_id: null, end_time: '2030-03-04T17:00:00.000Z', duration_minutes: 60 })

    const short = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z')
    expect(short.status).toBe(400)

    const same = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T17:00:00.000Z')
    expect(same.status).toBe(200)
  })

  it('keeps the booked length after the host makes the service longer', async () => {
    seed()
    db.current.rows('event_types')[0].duration_minutes = 60

    const longer = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T17:00:00.000Z')
    expect(longer.status).toBe(400)
    expect(stored()).toEqual({ start: START, end: END, count: 0 })

    const same = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z')
    expect(same.status).toBe(200)
    expect(stored()).toEqual({ start: '2030-03-05T16:00:00.000Z', end: '2030-03-05T16:30:00.000Z', count: 1 })
    expect(db.current.rows('bookings')[0].duration_minutes).toBe(30)
  })

  it('keeps the booked length after the host makes the service shorter', async () => {
    seed({ end_time: '2030-03-04T17:00:00.000Z', duration_minutes: 60 })

    const shorter = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z')
    expect(shorter.status).toBe(400)

    const same = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T17:00:00.000Z')
    expect(same.status).toBe(200)
    expect(db.current.rows('bookings')[0].duration_minutes).toBe(60)
  })

  it('uses the booked span when the booking has no stored length', async () => {
    seed({ end_time: '2030-03-04T17:00:00.000Z', duration_minutes: null })

    const same = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T17:00:00.000Z')
    expect(same.status).toBe(200)
    expect(db.current.rows('bookings')[0].duration_minutes).toBe(60)
  })

  it('refuses a meeting that has already started', async () => {
    seed({ start_time: '2030-03-01T11:45:00.000Z', end_time: '2030-03-01T12:15:00.000Z' })
    const res = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z')

    expect(res.status).toBe(400)
    expect(db.current.rows('bookings')[0].start_time).toBe('2030-03-01T11:45:00.000Z')
  })

  it('refuses a meeting that is already over', async () => {
    seed({ start_time: '2030-02-25T16:00:00.000Z', end_time: '2030-02-25T16:30:00.000Z' })
    const res = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z')

    expect(res.status).toBe(400)
    expect(db.current.rows('bookings')[0].start_time).toBe('2030-02-25T16:00:00.000Z')
  })

  it('refuses a cancelled booking', async () => {
    seed({ status: 'cancelled' })
    const res = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z')

    expect(res.status).toBe(400)
    expect(stored()).toEqual({ start: START, end: END, count: 0 })
  })

  it('refuses a booking still waiting on payment', async () => {
    seed({ status: 'pending' })
    const res = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z')

    expect(res.status).toBe(400)
    expect(stored()).toEqual({ start: START, end: END, count: 0 })
  })

  it('refuses a new time in the past', async () => {
    seed()
    // Thursday 2030-02-28 10:00
    const res = await reschedule('2030-02-28T16:00:00.000Z', '2030-02-28T16:30:00.000Z')

    expect(res.status).toBe(409)
    expect(stored()).toEqual({ start: START, end: END, count: 0 })
  })

  it('refuses a start that is not on the quarter hour', async () => {
    seed()
    const res = await reschedule('2030-03-05T16:07:00.000Z', '2030-03-05T16:37:00.000Z')

    expect(res.status).toBe(400)
    expect(stored()).toEqual({ start: START, end: END, count: 0 })
  })

  it('refuses a new time more than 90 days ahead', async () => {
    seed()
    // Tuesday 2030-06-04 10:00, daylight saving time
    const res = await reschedule('2030-06-04T15:00:00.000Z', '2030-06-04T15:30:00.000Z')

    expect(res.status).toBe(400)
    expect(stored()).toEqual({ start: START, end: END, count: 0 })
  })

  it('refuses times that are not dates', async () => {
    seed()
    const res = await reschedule('next tuesday', 'later')

    expect(res.status).toBe(400)
    expect(stored()).toEqual({ start: START, end: END, count: 0 })
  })

  it('refuses while a calendar is disconnected, like a new booking', async () => {
    seed({}, {
      calendar_accounts: [{
        id: 'cal-1',
        user_id: 'host',
        provider: 'google',
        account_email: 'host@example.com',
        access_token: 'plain-token',
        calendar_id: 'primary',
        include_in_availability: true,
        write_to_calendar: false,
        disconnected_at: '2030-02-20T00:00:00.000Z',
      }],
    })
    const res = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z')

    expect(res.status).toBe(409)
    expect(stored()).toEqual({ start: START, end: END, count: 0 })
  })

  it('does not offer a meeting that has already started', async () => {
    seed({ start_time: '2030-02-25T16:00:00.000Z', end_time: '2030-02-25T16:30:00.000Z' })
    const res = await lookup()

    expect(res.status).toBe(400)
  })

  it('does not offer a booking still waiting on payment', async () => {
    seed({ status: 'pending' })
    const res = await lookup()

    expect(res.status).toBe(400)
  })

  it('offers a confirmed meeting that is still ahead', async () => {
    seed()
    const res = await lookup()

    expect(res.status).toBe(200)
    expect((await res.json()).booking.currentStartTime).toBe(START)
  })
})
