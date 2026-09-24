import { NextRequest, NextResponse } from 'next/server'
import type Stripe from 'stripe'
import { stripe, verifyWebhookSignature } from '@/lib/payments/stripe'
import { supabaseAdmin } from '@/lib/supabase/server'
import { finalizeBooking } from '@/lib/booking/confirm'
import { releaseHold } from '@/lib/booking/holds'

const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET

/**
 * Stripe Webhook Handler
 *
 * The only place a paid booking is confirmed. Every event is signature
 * checked, and every update is conditional on the row still being in the
 * state the event moves it out of, so a replayed event changes nothing.
 *
 * Handles:
 * - checkout.session.completed: payment went through, confirm the booking
 * - checkout.session.expired: nobody paid, release the held time
 * - payment_intent.payment_failed: record what the card issuer said
 * - charge.refunded: mark the payment refunded
 * - account.updated: Connect account status changed
 */
export async function POST(request: NextRequest) {
  if (!stripe || !WEBHOOK_SECRET) {
    return NextResponse.json(
      { error: 'Stripe not configured' },
      { status: 500 }
    )
  }

  const body = await request.text()
  const signature = request.headers.get('stripe-signature')

  if (!signature) {
    return NextResponse.json(
      { error: 'Missing stripe-signature header' },
      { status: 400 }
    )
  }

  const event = verifyWebhookSignature(body, signature, WEBHOOK_SECRET)

  if (!event) {
    return NextResponse.json(
      { error: 'Invalid signature' },
      { status: 400 }
    )
  }

  if (!supabaseAdmin) {
    return NextResponse.json(
      { error: 'Database not configured' },
      { status: 500 }
    )
  }
  const db = supabaseAdmin

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object
        const bookingId = session.metadata?.booking_id

        if (!bookingId) {
          console.error('No booking_id in checkout session metadata')
          break
        }

        // Card payments are paid at completion; anything still unpaid here
        // settles later and must not confirm the time yet
        if (session.payment_status !== 'paid') {
          console.log(`Checkout ${session.id} completed but not paid yet (${session.payment_status})`)
          break
        }

        // Only a pending booking moves. A second delivery of this event finds
        // nothing to do and creates nothing.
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
          console.log(`Booking ${bookingId} was already handled; ignoring repeat event ${event.id}`)
          break
        }

        await db
          .from('payments')
          .update({
            status: 'succeeded',
            stripe_payment_intent_id: typeof session.payment_intent === 'string'
              ? session.payment_intent
              : session.payment_intent?.id || null,
            stripe_customer_id: typeof session.customer === 'string' ? session.customer : null,
            completed_at: new Date().toISOString(),
          })
          .eq('stripe_checkout_session_id', session.id)

        const host = booking.users as { id: string; name: string | null; email: string; timezone: string | null } | null
        const eventType = booking.event_types as { name: string } | null

        if (!host) {
          console.error(`Booking ${bookingId} has no host; confirmed without notifications`)
          break
        }

        await finalizeBooking(db, {
          host,
          booking,
          eventTypeId: booking.event_type_id,
          eventTypeName: eventType?.name || null,
        })

        console.log(`Payment completed for booking ${bookingId}`)
        break
      }

      case 'checkout.session.expired': {
        const session = event.data.object
        const bookingId = session.metadata?.booking_id

        if (!bookingId) {
          console.error('No booking_id in expired checkout session metadata')
          break
        }

        const released = await releaseHold(db, bookingId, 'Checkout closed before payment')
        console.log(`Checkout ${session.id} expired; booking ${bookingId} ${released ? 'released' : 'already settled'}`)
        break
      }

      case 'payment_intent.payment_failed': {
        const paymentIntent = event.data.object
        const paymentId = paymentIntent.metadata?.payment_id
        const failure = paymentIntent.last_payment_error

        if (!paymentId) {
          console.log(`Payment failed with no payment_id in metadata: ${paymentIntent.id}`)
          break
        }

        const { data: payment } = await db
          .from('payments')
          .select('id, booking_id, metadata, status')
          .eq('id', paymentId)
          .single()

        if (!payment) {
          console.error(`Payment ${paymentId} not found for failed intent ${paymentIntent.id}`)
          break
        }

        // The hold stays: Checkout lets the buyer try another card until the
        // session closes. What the issuer said is kept so the owner can see
        // why a time was held and never paid for.
        const failures = Array.isArray(payment.metadata?.failures) ? payment.metadata.failures : []
        failures.push({
          at: new Date().toISOString(),
          code: failure?.code || null,
          decline_code: failure?.decline_code || null,
          message: failure?.message || 'Payment failed',
        })

        await db
          .from('payments')
          .update({
            status: payment.status === 'succeeded' ? 'succeeded' : 'failed',
            stripe_payment_intent_id: paymentIntent.id,
            metadata: { ...(payment.metadata || {}), failures, last_error: failure?.message || 'Payment failed' },
          })
          .eq('id', paymentId)

        if (payment.booking_id) {
          await db
            .from('bookings')
            .update({ payment_status: 'failed' })
            .eq('id', payment.booking_id)
            .eq('status', 'pending')
        }

        console.log(`Payment failed: ${paymentIntent.id} (${failure?.code || 'no code'})`)
        break
      }

      case 'charge.refunded': {
        const charge = event.data.object
        const paymentIntentId = typeof charge.payment_intent === 'string'
          ? charge.payment_intent
          : charge.payment_intent?.id

        if (!paymentIntentId) break

        const { data: refunded } = await db
          .from('payments')
          .update({
            status: 'refunded',
            refunded_at: new Date().toISOString(),
          })
          .eq('stripe_payment_intent_id', paymentIntentId)
          .select('booking_id')

        for (const row of refunded || []) {
          if (row.booking_id) {
            await db.from('bookings').update({ payment_status: 'refunded' }).eq('id', row.booking_id)
          }
        }

        console.log(`Refund processed for payment intent: ${paymentIntentId}`)
        break
      }

      case 'account.updated': {
        // Stripe Connect account status changed
        const account = event.data.object as Stripe.Account
        
        await db
          .from('users')
          .update({
            stripe_account_status: account.charges_enabled ? 'active' : 'restricted',
            stripe_onboarding_completed: account.details_submitted,
          })
          .eq('stripe_account_id', account.id)

        console.log(`Connect account updated: ${account.id}`)
        break
      }

      default:
        console.log(`Unhandled webhook event: ${event.type}`)
    }

    return NextResponse.json({ received: true })
  } catch (error) {
    console.error('Error processing webhook:', error)
    return NextResponse.json(
      { error: 'Webhook processing failed' },
      { status: 500 }
    )
  }
}
