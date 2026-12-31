import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, sendRescheduleEmails, buildBookingRescheduledPayload } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  sendRescheduleEmails: vi.fn(),
  buildBookingRescheduledPayload: vi.fn(),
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
  getFreeBusy: vi.fn().mockResolvedValue({ calendars: { primary: { busy: [] } } }),
  createCalendarEvent: vi.fn(),
  deleteCalendarEvent: vi.fn(),
  updateCalendarEvent: vi.fn(),
}))
vi.mock('@/lib/webhooks', () => ({
  sendWebhook: vi.fn().mockResolvedValue(undefined),
  buildBookingRescheduledPayload,
}))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/bookings/reschedule/route'

// Friday 2030-03-01, before daylight saving, so Chicago is UTC-6.
// The meeting is Monday 2030-03-04 10:00 to 10:30 in Chicago.
const NOW = '2030-03-01T12:00:00.000Z'

// Tuesday 2030-03-05 10:00 to 10:30 in Chicago, written with a "UTC+99"
// suffix. JavaScript reads it as 99 hours ahead of UTC; Postgres does not.
const NEW_START = '2030-03-05T16:00:00.000Z'
const NEW_END = '2030-03-05T16:30:00.000Z'
const NEW_START_UTC_PLUS_99 = '2030-03-09 19:00 UTC+99'
const NEW_END_UTC_PLUS_99 = '2030-03-09 19:30 UTC+99'

function seed() {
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
        start_time: '2030-03-04T16:00:00.000Z',
        end_time: '2030-03-04T16:30:00.000Z',
        duration_minutes: 30,
        attendee_name: 'Pat Visitor',
        attendee_email: 'pat@example.com',
        location: null,
        external_event_id: null,
      },
    ],
  })
}

function reschedule(newStartTime: string, newEndTime: string) {
  return POST(
    new NextRequest('http://localhost:3000/api/bookings/reschedule', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.77' },
      body: JSON.stringify({ token: 'tok-1', newStartTime, newEndTime }),
    })
  )
}

describe('the times a moved booking stores', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    sendRescheduleEmails.mockReset()
    sendRescheduleEmails.mockResolvedValue({ attendeeEmail: true, hostEmail: true })
    buildBookingRescheduledPayload.mockReset()
    buildBookingRescheduledPayload.mockReturnValue({})
    seed()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('checks that the sample suffix reads as the intended moment in JavaScript', () => {
    expect(new Date(NEW_START_UTC_PLUS_99).toISOString()).toBe(NEW_START)
    expect(new Date(NEW_END_UTC_PLUS_99).toISOString()).toBe(NEW_END)
  })

  it('stores the checked times, not the strings sent', async () => {
    const res = await reschedule(NEW_START_UTC_PLUS_99, NEW_END_UTC_PLUS_99)

    expect(res.status).toBe(200)
    const row = db.current.rows('bookings')[0]
    expect(row.start_time).toBe(NEW_START)
    expect(row.end_time).toBe(NEW_END)
  })

  it('sends the checked times to the host webhook', async () => {
    await reschedule(NEW_START_UTC_PLUS_99, NEW_END_UTC_PLUS_99)

    expect(buildBookingRescheduledPayload).toHaveBeenCalledWith(
      expect.objectContaining({ new_start_time: NEW_START, new_end_time: NEW_END })
    )
  })
})
