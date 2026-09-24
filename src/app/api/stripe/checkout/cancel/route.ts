import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { expireCheckoutSession } from '@/lib/payments/stripe'
import { releaseHold } from '@/lib/booking/holds'
import { resolveBaseUrl } from '@/lib/baseUrl'

/**
 * Where Stripe sends a visitor who backs out of Checkout. The held time is
 * let go right away instead of waiting for the session to time out, and the
 * session is closed at Stripe so it cannot be paid afterwards.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const bookingId = searchParams.get('booking')
  const sessionId = searchParams.get('session')
  const home = new URL('/', resolveBaseUrl(request))

  if (!bookingId || !sessionId || !supabaseAdmin) {
    return NextResponse.redirect(home)
  }

  const { data: payment } = await supabaseAdmin
    .from('payments')
    .select('id, booking_id, users (username)')
    .eq('stripe_checkout_session_id', sessionId)
    .eq('booking_id', bookingId)
    .single()

  if (!payment) {
    return NextResponse.redirect(home)
  }

  await expireCheckoutSession(sessionId)
  await releaseHold(supabaseAdmin, bookingId, 'Visitor left Checkout before paying')

  const host = payment.users as unknown as { username: string | null } | null
  const back = new URL(`/${host?.username || ''}`, resolveBaseUrl(request))
  back.searchParams.set('payment', 'cancelled')
  return NextResponse.redirect(back)
}
