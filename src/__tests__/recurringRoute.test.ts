import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/calendar/googleClient', () => ({ getFreeBusy: vi.fn(), createCalendarEvent: vi.fn() }))
vi.mock('@/lib/email/transport', () => ({ deliverEmail: vi.fn(), emailConfigured: () => true }))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/bookings/recurring/route'

const PAID_ID = '22222222-2222-4222-8222-222222222222'

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest('http://localhost:3000/api/bookings/recurring', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.21' },
      body: JSON.stringify(body),
    })
  )
}

describe('recurring bookings and paid services', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({
      users: [{ id: 'host', username: 'svc', name: 'Host', email: 'host@example.com', timezone: 'America/Chicago' }],
      event_types: [
        { id: PAID_ID, user_id: 'host', name: 'Site build', is_active: true, is_paid: true, price_cents: 25000, currency: 'usd', duration_minutes: 30 },
      ],
    })
  })

  it('refuses a paid service with a plain message and books nothing', async () => {
    const start = new Date(Date.now() + 7 * 86_400_000)
    start.setUTCHours(15, 0, 0, 0)
    const end = new Date(start.getTime() + 30 * 60_000)

    const res = await post({
      eventTypeId: PAID_ID,
      recurrence: { type: 'weekly', interval: 1, endType: 'count', count: 3, daysOfWeek: [start.getUTCDay()] },
      firstSlotStart: start.toISOString(),
      firstSlotEnd: end.toISOString(),
      attendeeName: 'Visitor',
      attendeeEmail: 'visitor@example.com',
      attendeeTimezone: 'America/Chicago',
    })

    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Paid services cannot be booked as a repeating series. Please book a single time.')
    expect(db.current.rows('bookings')).toHaveLength(0)
    expect(db.current.rows('booking_series')).toHaveLength(0)
  })
})
