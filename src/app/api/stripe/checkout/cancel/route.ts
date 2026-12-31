import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { syncPendingPayment } from '@/lib/payments/confirm'
import { resolveBaseUrl } from '@/lib/baseUrl'

/**
 * Where Stripe sends a visitor who backs out of Checkout. Stripe is asked
 * first: a session that was paid keeps its booking, even when this lands
 * before the webhook. An unpaid one is closed at Stripe so it cannot be paid
 * afterwards, and only then is the held time let go.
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

  const state = await syncPendingPayment(supabaseAdmin, bookingId, {
    closeIfOpen: true,
    closeReason: 'Visitor left Checkout before paying',
  })

  const host = payment.users as unknown as { username: string | null } | null
  // Encoded, so an older username with a slash in it stays a path on this site
  const hostPath = `/${encodeURIComponent(host?.username || '')}`

  // Paid, or not known to be unpaid: the status page shows what the booking
  // says and keeps checking, instead of saying nothing was charged
  if (state !== 'released') {
    const status = new URL(`${hostPath}/paid/${encodeURIComponent(bookingId)}`, resolveBaseUrl(request))
    status.searchParams.set('session', sessionId)
    return NextResponse.redirect(status)
  }

  const back = new URL(hostPath, resolveBaseUrl(request))
  back.searchParams.set('payment', 'cancelled')
  return NextResponse.redirect(back)
}
