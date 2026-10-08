import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactElement } from 'react'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/intake/questions', () => ({ loadIntakeQuestions: vi.fn(async () => []) }))

import BookingPage from '@/app/[username]/page'
import PaidBookingPage from '@/app/[username]/paid/[bookingId]/page'

function seed(businessName: string | null) {
  db.current = new FakeSupabase({
    users: [
      { id: 'host', name: 'Test Owner', username: 'svc', image: null, welcome_message: null, brand_color: 'violet', business_name: businessName },
    ],
    event_types: [{ id: 'et-1', user_id: 'host', name: 'Intro call', duration_minutes: 30, is_active: true, sort_index: 0 }],
    bookings: [
      {
        id: 'bk-1', user_id: 'host', event_type_id: 'et-1', status: 'confirmed', payment_id: 'pay-1',
        start_time: '2030-03-04T15:00:00.000Z', end_time: '2030-03-04T15:30:00.000Z', duration_minutes: 30,
        attendee_name: 'Example Visitor', attendee_email: 'visitor@example.com', attendee_timezone: null,
        location: null, external_event_id: null,
      },
    ],
    payments: [
      { id: 'pay-1', user_id: 'host', booking_id: 'bk-1', status: 'succeeded', stripe_checkout_session_id: 'cs_test_1' },
    ],
  })
}

async function publicPageUser() {
  const element = (await BookingPage({
    params: Promise.resolve({ username: 'svc' }),
    searchParams: Promise.resolve({}),
  })) as ReactElement<{ user: { name: string; businessName: string | null } }>
  return element.props.user
}

async function paidPageHostName() {
  const element = (await PaidBookingPage({
    params: Promise.resolve({ username: 'svc', bookingId: 'bk-1' }),
    searchParams: Promise.resolve({ session: 'cs_test_1' }),
  })) as ReactElement<{ hostName: string }>
  return element.props.hostName
}

describe('booking pages and the business name', () => {
  beforeEach(() => seed(null))

  it("names the owner on the public page when no business name is set", async () => {
    expect(await publicPageUser()).toMatchObject({ name: 'Test Owner', businessName: null })
  })

  it('names the business on the public page when one is set', async () => {
    seed('Example Studio')
    expect(await publicPageUser()).toMatchObject({ name: 'Example Studio', businessName: 'Example Studio' })
  })

  it('passes the same name to the page a buyer lands on after paying', async () => {
    expect(await paidPageHostName()).toBe('Test Owner')
    seed('Example Studio')
    expect(await paidPageHostName()).toBe('Example Studio')
  })
})
