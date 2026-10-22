import type { SupabaseClient } from '@supabase/supabase-js'
import { syncPendingPayment } from '@/lib/payments/confirm'

/**
 * How long a time stays held while its Checkout session is open. Stripe
 * will not accept a session that expires sooner than 30 minutes out.
 */
export const HOLD_MINUTES = 45

/** Postgres exclusion violation, raised when two bookings overlap. */
export const DOUBLE_BOOKING_CODE = '23P01'

export const TIME_TAKEN_MESSAGE = 'This time was just taken. Please pick another one.'

export interface BookedPeriod {
  id: string
  start_time: string
  end_time: string
}

export function holdExpiry(from: Date = new Date()): Date {
  return new Date(from.getTime() + HOLD_MINUTES * 60 * 1000)
}

/**
 * Times that are taken in our own records: confirmed bookings, plus pending
 * ones whose hold has not run out. Calendar events cover confirmed bookings
 * only after the calendar write succeeds, so this is what keeps a held time
 * off the picker.
 */
export async function fetchBookedPeriods(
  db: SupabaseClient,
  userId: string,
  start: Date,
  end: Date
): Promise<BookedPeriod[]> {
  const now = new Date().toISOString()
  const { data, error } = await db
    .from('bookings')
    .select('id, start_time, end_time, status, hold_expires_at')
    .eq('user_id', userId)
    .in('status', ['confirmed', 'pending'])
    .lt('start_time', end.toISOString())
    .gt('end_time', start.toISOString())

  if (error) {
    console.error('Error reading booked periods:', error)
    return []
  }

  return (data || [])
    .filter((row) => row.status === 'confirmed' || (row.hold_expires_at && row.hold_expires_at > now))
    .map((row) => ({ id: row.id, start_time: row.start_time, end_time: row.end_time }))
}

/**
 * Let go of a pending booking that was never paid. Only a pending row moves,
 * so a booking the webhook confirmed a moment earlier is left alone.
 */
export async function releaseHold(
  db: SupabaseClient,
  bookingId: string,
  reason: string
): Promise<boolean> {
  const { data, error } = await db
    .from('bookings')
    .update({
      status: 'cancelled',
      payment_status: 'expired',
      cancelled_at: new Date().toISOString(),
      cancellation_reason: reason,
      hold_expires_at: null,
    })
    .eq('id', bookingId)
    .eq('status', 'pending')
    .select('id')

  if (error) {
    console.error('Error releasing hold:', error)
    return false
  }
  if (!data || data.length === 0) return false

  await db
    .from('payments')
    .update({ status: 'expired' })
    .eq('booking_id', bookingId)
    .eq('status', 'pending')

  return true
}

/**
 * Release every hold that has run out for this host. Called before a time is
 * offered or taken, so a missed Stripe event never keeps a time blocked.
 * Stripe is asked first, so a visitor who paid while the webhook was lost
 * keeps their time. A Stripe that cannot be read is not proof of payment,
 * so those holds are let go as before.
 */
export async function releaseExpiredHolds(db: SupabaseClient, userId: string): Promise<number> {
  const { data, error } = await db
    .from('bookings')
    .select('id')
    .eq('user_id', userId)
    .eq('status', 'pending')
    .lt('hold_expires_at', new Date().toISOString())

  if (error || !data) return 0

  let released = 0
  for (const row of data) {
    const synced = await syncPendingPayment(db, row.id, { closeIfOpen: true })
    if (synced === 'released') {
      released++
      continue
    }
    if (synced !== 'unreadable') continue
    if (await releaseHold(db, row.id, 'Payment was not completed before the hold ran out')) {
      released++
    }
  }
  return released
}
