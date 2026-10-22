import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, getServerSession, createCalendarEvent } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  getServerSession: vi.fn(),
  createCalendarEvent: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/lib/calendar/googleClient', () => ({ createCalendarEvent }))
vi.mock('@/lib/crypto', () => ({ decryptToken: (value: string) => value }))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/bookings/[id]/retry-sync/route'

function seed(locationType: string | null) {
  db.current = new FakeSupabase({
    users: [{ id: 'host', name: 'Host', email: 'host@example.com', timezone: 'America/Chicago' }],
    event_types: [{ id: 'svc-1', user_id: 'host', name: 'Intro call', location_type: locationType }],
    calendar_accounts: [
      { id: 'cal-1', user_id: 'host', provider: 'google', access_token: 'token', calendar_id: 'primary', write_to_calendar: true },
    ],
    bookings: [
      {
        id: 'bk-1',
        user_id: 'host',
        event_type_id: 'svc-1',
        status: 'confirmed',
        start_time: '2030-03-04T16:00:00.000Z',
        end_time: '2030-03-04T16:30:00.000Z',
        attendee_name: 'Pat Visitor',
        attendee_email: 'pat@example.com',
        external_status: 'failed',
        external_event_id: null,
        location: null,
      },
    ],
  })
}

function retry() {
  return POST(new NextRequest('http://localhost:3000/api/bookings/bk-1/retry-sync', { method: 'POST' }), {
    params: Promise.resolve({ id: 'bk-1' }),
  })
}

describe('retrying a calendar sync', () => {
  beforeEach(() => {
    getServerSession.mockReset()
    getServerSession.mockResolvedValue({ user: { email: 'host@example.com' } })
    createCalendarEvent.mockReset()
    createCalendarEvent.mockResolvedValue({
      id: 'evt-1',
      conferenceData: { entryPoints: [{ entryPointType: 'video', uri: 'https://meet.google.com/abc-defg-hij' }] },
    })
  })

  it('adds a Meet for a Google Meet service', async () => {
    seed(null)
    const res = await retry()

    expect(res.status).toBe(200)
    expect(createCalendarEvent.mock.calls[0][2].conferenceDataVersion).toBe(1)
    expect((await res.json()).meetLink).toBe('https://meet.google.com/abc-defg-hij')
    expect(db.current.rows('bookings')[0].location).toBe('https://meet.google.com/abc-defg-hij')
  })

  it('adds no Meet for a phone service', async () => {
    seed('phone')
    const res = await retry()

    expect(res.status).toBe(200)
    expect(createCalendarEvent.mock.calls[0][2]).not.toHaveProperty('conferenceDataVersion')
    expect((await res.json()).meetLink).toBeUndefined()
    expect(db.current.rows('bookings')[0].location).toBeNull()
    expect(db.current.rows('bookings')[0].external_event_id).toBe('evt-1')
  })
})
