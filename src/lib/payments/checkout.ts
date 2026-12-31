import { randomBytes } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createCheckoutSession, stripe } from '@/lib/payments/stripe'
import { isValidCents } from '@/lib/payments/price'
import { DOUBLE_BOOKING_CODE, holdExpiry, releaseHold, TIME_TAKEN_MESSAGE } from '@/lib/booking/holds'
import { isOwnerEmail } from '@/lib/ownerAuth'

export const PAYMENTS_UNAVAILABLE_MESSAGE = 'Payments are not set up for this page yet. Please try again later.'

export interface PaidEventType {
  id: string
  name: string
  is_paid?: boolean | null
  price_cents?: number | null
  currency?: string | null
  deliverable?: string | null
}

export function isPaidEventType(eventType: PaidEventType | null | undefined): eventType is PaidEventType {
  return Boolean(
    eventType && eventType.is_paid === true && isValidCents(eventType.price_cents) && eventType.price_cents > 0
  )
}

/**
 * Who receives the money. A host with a connected Stripe account is paid
 * through Connect, the model this app was built on. The platform owner
 * selling their own services has no account to connect to, so their
 * payments land on the platform account itself.
 */
export function canTakePayments(host: { email: string; stripe_account_id?: string | null }): boolean {
  if (!stripe) return false
  return Boolean(host.stripe_account_id) || isOwnerEmail(host.email)
}

export interface StartPaidBookingParams {
  host: { id: string; email: string; username: string; stripe_account_id?: string | null }
  eventType: PaidEventType
  startTime: string
  endTime: string
  durationMinutes: number
  attendeeName: string
  attendeeEmail: string
  attendeeTimezone?: string
  notes?: string
  intakeAnswers?: Array<{ question: string; answer: string }>
  linkCode?: string | null
  baseUrl: string
}

export type StartPaidBookingResult =
  | { ok: true; bookingId: string; checkoutUrl: string; holdExpiresAt: string }
  | { ok: false; status: number; error: string }

/**
 * Take the time off the calendar, record the pending payment, and hand back
 * the Checkout URL. Nothing here confirms anything: the booking stays pending
 * until Stripe says the money arrived.
 */
export async function startPaidBooking(
  db: SupabaseClient,
  params: StartPaidBookingParams
): Promise<StartPaidBookingResult> {
  const { host, eventType } = params

  if (!canTakePayments(host)) {
    return { ok: false, status: 503, error: PAYMENTS_UNAVAILABLE_MESSAGE }
  }

  const expiresAt = holdExpiry()
  const { data: booking, error: bookingError } = await db
    .from('bookings')
    .insert({
      user_id: host.id,
      event_type_id: eventType.id,
      attendee_name: params.attendeeName,
      attendee_email: params.attendeeEmail,
      attendee_timezone: params.attendeeTimezone || null,
      start_time: new Date(params.startTime).toISOString(),
      end_time: new Date(params.endTime).toISOString(),
      duration_minutes: params.durationMinutes,
      notes: params.notes || null,
      ...(params.intakeAnswers ? { intake_answers: params.intakeAnswers } : {}),
      ...(params.linkCode ? { link_code: params.linkCode } : {}),
      status: 'pending',
      payment_status: 'pending',
      hold_expires_at: expiresAt.toISOString(),
      cancellation_token: randomBytes(32).toString('hex'),
      reschedule_token: randomBytes(32).toString('hex'),
      external_status: 'pending',
      external_retry_count: 0,
    })
    .select('id')
    .single()

  if (bookingError || !booking) {
    if (bookingError?.code === DOUBLE_BOOKING_CODE) {
      return { ok: false, status: 409, error: TIME_TAKEN_MESSAGE }
    }
    console.error('Error holding booking:', bookingError)
    return { ok: false, status: 500, error: 'Failed to create booking' }
  }

  const { data: payment, error: paymentError } = await db
    .from('payments')
    .insert({
      user_id: host.id,
      booking_id: booking.id,
      event_type_id: eventType.id,
      amount_cents: eventType.price_cents,
      currency: eventType.currency || 'usd',
      status: 'pending',
      payer_email: params.attendeeEmail,
      payer_name: params.attendeeName,
    })
    .select('id')
    .single()

  if (paymentError || !payment) {
    console.error('Error recording pending payment:', paymentError)
    await releaseHold(db, booking.id, 'Payment record could not be created')
    return { ok: false, status: 500, error: 'Failed to start payment' }
  }

  await db.from('bookings').update({ payment_id: payment.id }).eq('id', booking.id)

  const session = await createCheckoutSession({
    eventTypeName: eventType.name,
    description: eventType.deliverable || undefined,
    priceInCents: eventType.price_cents as number,
    currency: eventType.currency || 'usd',
    hostStripeAccountId: host.stripe_account_id || null,
    bookingId: booking.id,
    paymentId: payment.id,
    attendeeEmail: params.attendeeEmail,
    attendeeName: params.attendeeName,
    expiresAt: expiresAt,
    successUrl: `${params.baseUrl}/${host.username}/paid/${booking.id}?session={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${params.baseUrl}/api/stripe/checkout/cancel?booking=${booking.id}&session={CHECKOUT_SESSION_ID}`,
  })

  if (!session?.url) {
    await releaseHold(db, booking.id, 'Checkout session could not be created')
    return { ok: false, status: 502, error: 'Could not start the payment. Please try again.' }
  }

  await db
    .from('payments')
    .update({ stripe_checkout_session_id: session.sessionId })
    .eq('id', payment.id)

  return { ok: true, bookingId: booking.id, checkoutUrl: session.url, holdExpiresAt: expiresAt.toISOString() }
}
