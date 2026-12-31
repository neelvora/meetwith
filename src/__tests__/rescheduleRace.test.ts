import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { FakeSupabase, type Row } from './helpers/fakeSupabase'

const { db, sendRescheduleEmails, getFreeBusy, updateCalendarEvent, fetchBookedPeriods } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  sendRescheduleEmails: vi.fn(),
  getFreeBusy: vi.fn(),
  updateCalendarEvent: vi.fn(),
  fetchBookedPeriods: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/email', () => ({ sendRescheduleEmails }))
vi.mock('@/lib/booking/holds', () => ({
  releaseExpiredHolds: vi.fn().mockResolvedValue(0),
  fetchBookedPeriods,
}))
vi.mock('@/lib/calendar/googleClient', () => ({
  getFreeBusy,
  createCalendarEvent: vi.fn(),
  deleteCalendarEvent: vi.fn(),
  updateCalendarEvent,
}))
vi.mock('@/lib/webhooks', () => ({
  sendWebhook: vi.fn().mockResolvedValue(undefined),
  buildBookingRescheduledPayload: vi.fn().mockReturnValue({}),
}))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/bookings/reschedule/route'

// Friday 2030-03-01, before daylight saving, so Chicago is UTC-6.
// The meeting is Monday 2030-03-04 10:00 to 10:30 in Chicago.
const NOW = '2030-03-01T12:00:00.000Z'
const START = '2030-03-04T16:00:00.000Z'
const END = '2030-03-04T16:30:00.000Z'
const NEW_MEET_URL = 'https://meet.google.com/new-link-abc'

// The host's calendar that bookings are written to
const WRITE_CALENDAR: Row = {
  id: 'cal-1', user_id: 'host', provider: 'google', provider_account_id: 'g-host', account_email: 'host@example.com',
  access_token: 'access', refresh_token: 'refresh', calendar_id: 'primary', include_in_availability: false, write_to_calendar: true,
}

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

const booking = () => db.current.rows('bookings')[0]

describe('one reschedule link used more than once', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    sendRescheduleEmails.mockReset()
    sendRescheduleEmails.mockResolvedValue({ attendeeEmail: true, hostEmail: true })
    getFreeBusy.mockReset()
    getFreeBusy.mockResolvedValue({ calendars: { primary: { busy: [] } } })
    updateCalendarEvent.mockReset()
    updateCalendarEvent.mockResolvedValue({})
    fetchBookedPeriods.mockReset()
    fetchBookedPeriods.mockResolvedValue([])
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('moves the meeting once when both requests arrive at the same time', async () => {
    seed({ reschedule_count: 2 })

    const [a, b] = await Promise.all([
      reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z'),
      reschedule('2030-03-06T16:00:00.000Z', '2030-03-06T16:30:00.000Z'),
    ])

    expect([a.status, b.status].sort()).toEqual([200, 409])
    expect(sendRescheduleEmails).toHaveBeenCalledTimes(1)
    expect(booking().reschedule_count).toBe(3)
  })

  it('moves the calendar event only for the request that moved the meeting', async () => {
    seed({ external_event_id: 'evt-1' }, { calendar_accounts: [{ ...WRITE_CALENDAR }] })

    await Promise.all([
      reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z'),
      reschedule('2030-03-06T16:00:00.000Z', '2030-03-06T16:30:00.000Z'),
    ])

    expect(updateCalendarEvent).toHaveBeenCalledTimes(1)
    const [, , , moved] = updateCalendarEvent.mock.calls[0]
    expect(moved.start.toISOString()).toBe(booking().start_time)
  })

  it('does not move a meeting cancelled while the request was being checked', async () => {
    seed()
    fetchBookedPeriods.mockImplementationOnce(async () => {
      booking().status = 'cancelled'
      return []
    })

    const res = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z')

    expect(res.status).toBe(409)
    expect(booking()).toMatchObject({ status: 'cancelled', start_time: START, reschedule_token: 'tok-1' })
    expect(sendRescheduleEmails).not.toHaveBeenCalled()
  })

  it('still saves and sends the Meet link the calendar gives back', async () => {
    seed({ external_event_id: 'evt-1', location: 'https://meet.google.com/old-link' }, { calendar_accounts: [{ ...WRITE_CALENDAR }] })
    updateCalendarEvent.mockResolvedValue({
      conferenceData: { entryPoints: [{ entryPointType: 'video', uri: NEW_MEET_URL }] },
    })

    const res = await reschedule('2030-03-05T16:00:00.000Z', '2030-03-05T16:30:00.000Z')

    expect(res.status).toBe(200)
    expect((await res.json()).booking.meetLink).toBe(NEW_MEET_URL)
    expect(booking()).toMatchObject({ location: NEW_MEET_URL, start_time: '2030-03-05T16:00:00.000Z' })
    expect(sendRescheduleEmails).toHaveBeenCalledWith(expect.objectContaining({ meetLink: NEW_MEET_URL }))
  })
})
