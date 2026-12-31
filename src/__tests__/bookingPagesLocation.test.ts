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

const PRIVATE_VALUES = ['512-555-0100', 'https://zoom.us/j/123456789', '100 Main St', 'Suite 5, 200 Oak Ave']

function seed(paidStatus: 'pending' | 'confirmed') {
  db.current = new FakeSupabase({
    users: [{ id: 'host', name: 'Test Owner', username: 'svc', image: null, welcome_message: null, brand_color: 'violet' }],
    event_types: [
      { id: 'et-phone', user_id: 'host', slug: 'phone', name: 'Phone check', duration_minutes: 30, is_active: true, sort_index: 0, location_type: 'phone', location_value: '512-555-0100' },
      { id: 'et-zoom', user_id: 'host', slug: 'zoom', name: 'Zoom call', duration_minutes: 30, is_active: true, sort_index: 1, location_type: 'zoom', location_value: 'https://zoom.us/j/123456789' },
      { id: 'et-office', user_id: 'host', slug: 'office', name: 'Office visit', duration_minutes: 30, is_active: true, sort_index: 2, location_type: 'in_person', location_value: '100 Main St' },
      { id: 'et-custom', user_id: 'host', slug: 'custom', name: 'Studio session', duration_minutes: 30, is_active: true, sort_index: 3, location_type: 'custom', location_value: 'Suite 5, 200 Oak Ave' },
    ],
    bookings: [
      {
        id: 'bk-1', user_id: 'host', event_type_id: 'et-phone', status: paidStatus, payment_id: 'pay-1',
        start_time: '2030-03-04T15:00:00.000Z', end_time: '2030-03-04T15:30:00.000Z', duration_minutes: 30,
        attendee_name: 'Example Visitor', attendee_email: 'visitor@example.com', attendee_timezone: null,
        location: null, external_event_id: null,
      },
    ],
    payments: [
      { id: 'pay-1', user_id: 'host', booking_id: 'bk-1', status: paidStatus === 'confirmed' ? 'succeeded' : 'pending', stripe_checkout_session_id: 'cs_test_1' },
    ],
  })
}

async function publicPage() {
  return (await BookingPage({
    params: Promise.resolve({ username: 'svc' }),
    searchParams: Promise.resolve({}),
  })) as ReactElement<{ eventTypes: Array<Record<string, unknown>> }>
}

async function paidPage() {
  return (await PaidBookingPage({
    params: Promise.resolve({ username: 'svc', bookingId: 'bk-1' }),
    searchParams: Promise.resolve({ session: 'cs_test_1' }),
  })) as ReactElement<Record<string, unknown>>
}

describe('the public booking page and private locations', () => {
  beforeEach(() => seed('confirmed'))

  it('sends each service with its kind of place and never the number, link or address', async () => {
    const element = await publicPage()
    const sent = JSON.stringify(element.props)
    for (const value of PRIVATE_VALUES) {
      expect(sent).not.toContain(value)
    }
    expect(element.props.eventTypes.map((et) => et.locationType)).toEqual(['phone', 'zoom', 'in_person', 'custom'])
    for (const et of element.props.eventTypes) {
      expect(et).not.toHaveProperty('locationValue')
    }
  })
})

describe('the page a buyer lands on after Checkout', () => {
  it('keeps the phone number off the page while the payment is unconfirmed', async () => {
    seed('pending')
    const element = await paidPage()
    expect(JSON.stringify(element.props)).not.toContain('512-555-0100')
    expect(element.props.initialLocation).toBeNull()
  })

  it('gives the phone number once the booking is confirmed', async () => {
    seed('confirmed')
    const element = await paidPage()
    expect(element.props.initialLocation).toBe('Phone call (512-555-0100)')
    expect(element.props.eventType).toMatchObject({ name: 'Phone check', locationType: 'phone' })
    expect(element.props.eventType).not.toHaveProperty('locationValue')
  })
})
