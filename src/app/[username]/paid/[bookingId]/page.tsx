import { notFound } from 'next/navigation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { paidBookingState } from '@/app/api/bookings/[id]/payment-status/route'
import PaidBookingStatus from './PaidBookingStatus'
import { displayName, loadBusinessName } from '@/lib/branding'
import { describeLocation } from '@/lib/location'

interface PaidBookingPageProps {
  params: Promise<{ username: string; bookingId: string }>
  searchParams: Promise<{ session?: string }>
}

/**
 * Where Stripe sends the visitor after Checkout. It shows what the database
 * says about the booking and waits for the webhook to confirm it; landing
 * here proves nothing on its own.
 */
export default async function PaidBookingPage({ params, searchParams }: PaidBookingPageProps) {
  const { username, bookingId } = await params
  const { session } = await searchParams

  if (!supabaseAdmin || !session) {
    notFound()
  }

  const { data: user } = await supabaseAdmin
    .from('users')
    .select('id, name, username')
    .eq('username', username)
    .single()

  if (!user) {
    notFound()
  }

  const { data: payment } = await supabaseAdmin
    .from('payments')
    .select(`
      id,
      bookings!payments_booking_id_fkey (
        id, status, start_time, end_time, duration_minutes, attendee_name, attendee_email,
        attendee_timezone, location, external_event_id, event_types (name, location_type, location_value)
      )
    `)
    .eq('booking_id', bookingId)
    .eq('user_id', user.id)
    .eq('stripe_checkout_session_id', session)
    .single()

  const booking = payment?.bookings as unknown as {
    id: string
    status: string
    start_time: string
    end_time: string
    duration_minutes: number
    attendee_name: string
    attendee_email: string
    attendee_timezone: string | null
    location: string | null
    external_event_id: string | null
    event_types: { name: string; location_type: string | null; location_value: string | null } | null
  } | null

  if (!payment || !booking) {
    notFound()
  }

  const businessName = await loadBusinessName(supabaseAdmin, user.id)
  // Having the Checkout link is not proof of payment, so the full location
  // waits until the booking is confirmed
  const location = booking.status === 'confirmed' && booking.event_types
    ? describeLocation(booking.event_types.location_type, booking.event_types.location_value)
    : null

  return (
    <PaidBookingStatus
      username={username}
      hostName={displayName({ name: user.name, business_name: businessName }, username)}
      bookingId={booking.id}
      sessionId={session}
      initialState={paidBookingState(booking)}
      initialMeetLink={booking.location}
      initialLocation={location}
      initialCalendarInvite={Boolean(booking.external_event_id)}
      eventType={{
        name: booking.event_types?.name || 'Meeting',
        duration: booking.duration_minutes,
        locationType: booking.event_types?.location_type || undefined,
      }}
      selectedSlot={{
        start: booking.start_time,
        end: booking.end_time,
        timezone: booking.attendee_timezone || undefined,
      }}
      attendeeName={booking.attendee_name}
      attendeeEmail={booking.attendee_email}
    />
  )
}
