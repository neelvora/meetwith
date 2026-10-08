import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { checkRateLimit, getClientId, RATE_LIMITS } from '@/lib/rateLimit'

export type PaidBookingState = 'pending' | 'confirmed' | 'released'

/**
 * What the visitor's confirmation page polls after Stripe sends them back.
 * The Checkout session id is the key: only the person who was on that
 * Checkout page has it. This reports state; it never changes it.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const clientId = getClientId(request)
  const rateLimitResult = checkRateLimit(`payment-status:${clientId}`, RATE_LIMITS.api)
  if (!rateLimitResult.success) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const { id } = await params
  const sessionId = new URL(request.url).searchParams.get('session')

  if (!sessionId || !supabaseAdmin) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const { data: payment } = await supabaseAdmin
    .from('payments')
    .select('id, status, bookings!payments_booking_id_fkey (id, status, payment_status, location, external_event_id)')
    .eq('booking_id', id)
    .eq('stripe_checkout_session_id', sessionId)
    .single()

  const booking = (payment?.bookings as unknown as { id: string; status: string; payment_status: string | null; location: string | null; external_event_id?: string | null } | null) || null

  if (!payment || !booking) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  return NextResponse.json({
    state: paidBookingState(booking),
    meetLink: booking.location || null,
    calendarInvite: Boolean(booking.external_event_id),
  })
}

export function paidBookingState(booking: { status: string }): PaidBookingState {
  if (booking.status === 'confirmed') return 'confirmed'
  if (booking.status === 'pending') return 'pending'
  return 'released'
}
