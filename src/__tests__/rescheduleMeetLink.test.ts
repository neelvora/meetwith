import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, sendRescheduleEmails } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  sendRescheduleEmails: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/email', () => ({ sendRescheduleEmails }))
vi.mock('@/lib/availability/validateSlot', () => ({ validateSlot: vi.fn().mockResolvedValue({ valid: true }) }))
vi.mock('@/lib/booking/holds', () => ({
  releaseExpiredHolds: vi.fn().mockResolvedValue(0),
  fetchBookedPeriods: vi.fn().mockResolvedValue([]),
}))
vi.mock('@/lib/calendar/googleClient', () => ({
  createCalendarEvent: vi.fn(),
  deleteCalendarEvent: vi.fn(),
  updateCalendarEvent: vi.fn(),
}))
vi.mock('@/lib/webhooks', () => ({
  sendWebhook: vi.fn().mockResolvedValue(undefined),
  buildBookingRescheduledPayload: vi.fn().mockReturnValue({}),
}))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/bookings/reschedule/route'

const MEET_URL = 'https://meet.google.com/abc-defg-hij'

function seed(locationType: string | null) {
  db.current = new FakeSupabase({
    users: [{ id: 'host', username: 'svc', name: 'Host', email: 'host@example.com', timezone: 'America/Chicago', business_name: null }],
    event_types: [{ id: 'svc-1', user_id: 'host', name: 'Intro call', duration_minutes: 30, location_type: locationType }],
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
        attendee_name: 'Pat Visitor',
        attendee_email: 'pat@example.com',
        location: MEET_URL,
        external_event_id: null,
      },
    ],
  })
}

function reschedule() {
  return POST(
    new NextRequest('http://localhost:3000/api/bookings/reschedule', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.31' },
      body: JSON.stringify({
        token: 'tok-1',
        newStartTime: '2030-03-05T16:00:00.000Z',
        newEndTime: '2030-03-05T16:30:00.000Z',
      }),
    })
  )
}

describe('the Meet link on a rescheduled booking', () => {
  beforeEach(() => {
    // A few days before the meeting, so the new time is within the booking window
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2030-03-01T12:00:00.000Z'))
    sendRescheduleEmails.mockReset()
    sendRescheduleEmails.mockResolvedValue({ attendeeEmail: true, hostEmail: true })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps the Meet link for a Google Meet service', async () => {
    seed(null)
    const res = await reschedule()

    expect(res.status).toBe(200)
    expect(sendRescheduleEmails.mock.calls[0][0].meetLink).toBe(MEET_URL)
    expect((await res.json()).booking.meetLink).toBe(MEET_URL)
  })

  it('leaves an old Meet link out for a phone service', async () => {
    seed('phone')
    const res = await reschedule()

    expect(res.status).toBe(200)
    expect(sendRescheduleEmails.mock.calls[0][0].meetLink).toBeUndefined()
    expect((await res.json()).booking.meetLink).toBeNull()
  })
})
