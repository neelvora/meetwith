import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { checkRateLimit, getClientId, RATE_LIMITS } from '@/lib/rateLimit'
import { syncPendingPayment } from '@/lib/payments/confirm'
import { describeLocation } from '@/lib/location'

export type PaidBookingState = 'pending' | 'confirmed' | 'released'

/** How long the webhook gets before the page's polls start asking Stripe. */
export const WEBHOOK_GRACE_MS = 10_000

/**
 * What the visitor's confirmation page polls after Stripe sends them back.
 * The Checkout session id is the key: only the person who was on that
 * Checkout page has it. When the webhook is late, Stripe is asked directly,
 * and only Stripe saying the session was paid confirms the booking.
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

  const db = supabaseAdmin
  const loadBooking = async (): Promise<PaidBookingRow | null> => {
    const { data: payment } = await db
      .from('payments')
      .select('id, status, bookings!payments_booking_id_fkey (id, status, payment_status, location, external_event_id, created_at, event_types (location_type, location_value))')
      .eq('booking_id', id)
      .eq('stripe_checkout_session_id', sessionId)
      .single()
    return (payment?.bookings as unknown as PaidBookingRow | null | undefined) || null
  }

  let booking = await loadBooking()
  if (!booking) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  if (booking.status === 'pending' && waitedForWebhook(booking.created_at)) {
    try {
      const synced = await syncPendingPayment(db, booking.id)
      if (synced === 'confirmed' || synced === 'released') {
        booking = (await loadBooking()) || booking
      }
    } catch (error) {
      // The page polls again; report whatever the booking now says
      console.error(`Could not settle booking ${booking.id} from Stripe:`, error)
      booking = (await loadBooking()) || booking
    }
  }

  const state = paidBookingState(booking)
  const service = booking.event_types
  return NextResponse.json({
    state,
    meetLink: booking.location || null,
    calendarInvite: Boolean(booking.external_event_id),
    location: state === 'confirmed' && service ? describeLocation(service.location_type, service.location_value) : null,
  })
}

interface PaidBookingRow {
  id: string
  status: string
  payment_status: string | null
  location: string | null
  external_event_id?: string | null
  created_at?: string | null
  event_types?: { location_type: string | null; location_value: string | null } | null
}

function waitedForWebhook(createdAt: string | null | undefined): boolean {
  if (!createdAt) return true
  return Date.now() - new Date(createdAt).getTime() >= WEBHOOK_GRACE_MS
}

export function paidBookingState(booking: { status: string }): PaidBookingState {
  if (booking.status === 'confirmed') return 'confirmed'
  if (booking.status === 'pending') return 'pending'
  return 'released'
}
