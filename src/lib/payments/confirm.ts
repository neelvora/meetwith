import type { SupabaseClient } from '@supabase/supabase-js'
import { expireCheckoutSession, retrieveCheckoutSession } from '@/lib/payments/stripe'
import { finalizeBooking } from '@/lib/booking/confirm'
import { releaseHold } from '@/lib/booking/holds'

export type PaidCheckoutResult = 'confirmed' | 'already'

/**
 * Confirm the booking behind a paid Checkout session. Only a pending booking
 * moves, so a second call for the same session (a repeated webhook, or the
 * status page asking Stripe after the webhook landed) changes nothing.
 * Callers must already know Stripe reported the session paid, and pass the
 * booking the session was opened for.
 */
export async function confirmPaidCheckout(
  db: SupabaseClient,
  { bookingId, sessionId, paymentIntentId, customerId }: {
    bookingId: string
    sessionId: string
    paymentIntentId: string | null
    customerId: string | null
  }
): Promise<PaidCheckoutResult> {
  const { data: confirmedRows, error: confirmError } = await db
    .from('bookings')
    .update({
      status: 'confirmed',
      payment_status: 'succeeded',
      hold_expires_at: null,
    })
    .eq('id', bookingId)
    .eq('status', 'pending')
    .select(`
      *,
      event_types (name),
      users (id, name, email, timezone)
    `)

  if (confirmError) {
    throw confirmError
  }

  const booking = confirmedRows?.[0]
  if (!booking) {
    console.log(`Booking ${bookingId} was already handled for Checkout session ${sessionId}`)
    return 'already'
  }

  const paid = {
    status: 'succeeded',
    stripe_payment_intent_id: paymentIntentId,
    stripe_customer_id: customerId,
    completed_at: new Date().toISOString(),
  }
  const { data: paidRows } = await db
    .from('payments')
    .update(paid)
    .eq('stripe_checkout_session_id', sessionId)
    .select('id')

  // The session id is saved on the payment after Checkout opens, and that
  // write can fail; the booking's open payment is the same one
  if (!paidRows || paidRows.length === 0) {
    await db
      .from('payments')
      .update({ ...paid, stripe_checkout_session_id: sessionId })
      .eq('booking_id', bookingId)
      .in('status', ['pending', 'failed'])
  }

  const host = booking.users as { id: string; name: string | null; email: string; timezone: string | null } | null
  const eventType = booking.event_types as { name: string } | null

  if (!host) {
    console.error(`Booking ${bookingId} has no host; confirmed without notifications`)
    return 'confirmed'
  }

  await finalizeBooking(db, {
    host,
    booking,
    eventTypeId: booking.event_type_id,
    eventTypeName: eventType?.name || null,
  })

  console.log(`Payment completed for booking ${bookingId}`)
  return 'confirmed'
}

/**
 * Where a held paid booking stands after asking Stripe:
 * - confirmed: paid (confirmed now or earlier)
 * - released: the time was let go (Checkout closed unpaid, or earlier)
 * - pending: Stripe still has the Checkout open and unpaid
 * - unreadable: no Checkout session on record, or Stripe could not be asked
 */
export type PaymentSyncResult = 'confirmed' | 'released' | 'pending' | 'unreadable'

async function bookingState(db: SupabaseClient, bookingId: string): Promise<PaymentSyncResult | null> {
  const { data } = await db.from('bookings').select('id, status').eq('id', bookingId).maybeSingle()
  const status = (data as { status?: string } | null)?.status
  if (!status) return null
  if (status === 'confirmed') return 'confirmed'
  if (status === 'pending') return 'pending'
  return 'released'
}

/**
 * Settle a pending paid booking from Stripe's own answer, for when the
 * webhook never arrived. Nothing but a paid Checkout session confirms it.
 * With closeIfOpen, a session Stripe still has open is closed at Stripe
 * before the time is let go, so it cannot be paid afterwards.
 */
export async function syncPendingPayment(
  db: SupabaseClient,
  bookingId: string,
  options: { closeIfOpen?: boolean; closeReason?: string } = {}
): Promise<PaymentSyncResult> {
  const state = await bookingState(db, bookingId)
  if (state === null) return 'unreadable'
  if (state !== 'pending') return state

  const { data: payments } = await db
    .from('payments')
    .select('id, stripe_checkout_session_id')
    .eq('booking_id', bookingId)

  const sessionId = ((payments || []) as Array<{ stripe_checkout_session_id?: string | null }>)
    .map((row) => row.stripe_checkout_session_id)
    .find((id): id is string => Boolean(id))
  if (!sessionId) return 'unreadable'

  const session = await retrieveCheckoutSession(sessionId)
  if (!session) {
    console.error(`Could not read Checkout session ${sessionId} for booking ${bookingId}`)
    return 'unreadable'
  }

  if (session.payment_status === 'paid') {
    const result = await confirmPaidCheckout(db, {
      bookingId,
      sessionId,
      paymentIntentId: session.payment_intent,
      customerId: session.customer,
    })
    if (result === 'confirmed') return 'confirmed'
    const after = await bookingState(db, bookingId)
    if (after === 'released') {
      console.error(`Checkout ${sessionId} was paid but booking ${bookingId} had already been let go`)
    }
    return after ?? 'unreadable'
  }

  if (session.status === 'expired') {
    if (await releaseHold(db, bookingId, 'Checkout closed before payment')) return 'released'
    return (await bookingState(db, bookingId)) ?? 'unreadable'
  }

  if (options.closeIfOpen && session.status === 'open') {
    if (!(await expireCheckoutSession(sessionId))) return 'pending'
    const reason = options.closeReason ?? 'Payment was not completed before the hold ran out'
    if (await releaseHold(db, bookingId, reason)) return 'released'
    return (await bookingState(db, bookingId)) ?? 'unreadable'
  }

  return 'pending'
}
