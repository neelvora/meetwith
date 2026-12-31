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

import { readFileSync } from 'fs'
import { resolve } from 'path'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/bookings/[id]/payment-status/route'

function get(bookingId: string, session: string | null) {
  const url = new URL(`http://localhost:3000/api/bookings/${bookingId}/payment-status`)
  if (session) url.searchParams.set('session', session)
  return GET(new NextRequest(url, { headers: { 'x-forwarded-for': '203.0.113.9' } }), {
    params: Promise.resolve({ id: bookingId }),
  })
}

describe('payment status for the page the buyer lands on', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({
      event_types: [
        { id: 'et-phone', user_id: 'host', name: 'Phone check', location_type: 'phone', location_value: '512-555-0100' },
      ],
      bookings: [
        { id: 'bk-1', user_id: 'host', status: 'pending', payment_status: 'pending', payment_id: 'pay-1', location: null },
        { id: 'bk-2', user_id: 'host', status: 'confirmed', payment_status: 'succeeded', payment_id: 'pay-2', location: 'https://meet.google.com/abc', external_event_id: 'evt-2' },
        { id: 'bk-3', user_id: 'host', event_type_id: 'et-phone', status: 'pending', payment_status: 'pending', payment_id: 'pay-3', location: null, created_at: new Date().toISOString() },
        { id: 'bk-4', user_id: 'host', event_type_id: 'et-phone', status: 'confirmed', payment_status: 'succeeded', payment_id: 'pay-4', location: null },
      ],
      payments: [
        { id: 'pay-1', user_id: 'host', booking_id: 'bk-1', status: 'pending', stripe_checkout_session_id: 'cs_test_1' },
        { id: 'pay-2', user_id: 'host', booking_id: 'bk-2', status: 'succeeded', stripe_checkout_session_id: 'cs_test_2' },
        { id: 'pay-3', user_id: 'host', booking_id: 'bk-3', status: 'pending', stripe_checkout_session_id: 'cs_test_3' },
        { id: 'pay-4', user_id: 'host', booking_id: 'bk-4', status: 'succeeded', stripe_checkout_session_id: 'cs_test_4' },
      ],
    })
  })

  it('names the payments to bookings key, since the tables point at each other both ways', () => {
    // The database refuses an unqualified join between these two tables
    for (const file of [
      'src/app/api/bookings/[id]/payment-status/route.ts',
      'src/app/[username]/paid/[bookingId]/page.tsx',
    ]) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(source, file).toContain('bookings!payments_booking_id_fkey')
      expect(source, file).not.toMatch(/\bbookings \(/)
    }
  })

  it('reports a pending booking while the webhook has not arrived', async () => {
    const res = await get('bk-1', 'cs_test_1')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ state: 'pending', meetLink: null, calendarInvite: false, location: null })
  })

  it('reports confirmed with the meet link once the webhook landed', async () => {
    const res = await get('bk-2', 'cs_test_2')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ state: 'confirmed', meetLink: 'https://meet.google.com/abc', calendarInvite: true, location: null })
  })

  it('keeps the phone number back while the payment is unconfirmed', async () => {
    const res = await get('bk-3', 'cs_test_3')
    const body = await res.json()
    expect(body.state).toBe('pending')
    expect(body.location).toBeNull()
    expect(JSON.stringify(body)).not.toContain('512-555-0100')
  })

  it('gives the phone number once the paid booking is confirmed', async () => {
    const res = await get('bk-4', 'cs_test_4')
    expect(await res.json()).toMatchObject({ state: 'confirmed', location: 'Phone call (512-555-0100)' })
  })

  it('answers 404 without the matching Checkout session id', async () => {
    expect((await get('bk-1', 'cs_test_2')).status).toBe(404)
    expect((await get('bk-1', null)).status).toBe(404)
  })
})
