import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/server'
import { authOptions } from '@/lib/auth'
import { validateSlot } from '@/lib/availability/validateSlot'
import { checkRateLimit, getClientId, RATE_LIMITS } from '@/lib/rateLimit'
import { validateBookingRequest } from '@/lib/booking/validateRequest'
import { ensureAvailabilityRules } from '@/lib/availability/defaults'
import { finalizeBooking } from '@/lib/booking/confirm'
import {
  DOUBLE_BOOKING_CODE,
  fetchBookedPeriods,
  releaseExpiredHolds,
  TIME_TAKEN_MESSAGE,
} from '@/lib/booking/holds'
import { isPaidEventType, startPaidBooking } from '@/lib/payments/checkout'
import { resolveBaseUrl } from '@/lib/baseUrl'
import { knownLinkCode } from '@/lib/links/known'
import {
  TURNSTILE_TOKEN_FIELD,
  turnstileRejection,
  verifyTurnstile,
} from '@/lib/turnstile'
import type { CalendarAccount, AvailabilityRule } from '@/types'
import { decryptToken } from '@/lib/crypto'

interface BookingResponse {
  success: boolean
  bookingId: string
  message: string
  meetLink?: string
  location?: string
  calendarEventId?: string
  warnings?: string[]
  checkoutUrl?: string
  paymentPending?: boolean
}

export async function POST(request: NextRequest) {
  try {
    // Rate limit check
    const clientId = getClientId(request)
    const rateLimitResult = checkRateLimit(`booking:${clientId}`, RATE_LIMITS.booking)
    
    if (!rateLimitResult.success) {
      return NextResponse.json(
        { 
          error: 'Too many booking requests. Please try again later.',
          retryAfter: rateLimitResult.resetIn 
        },
        { 
          status: 429,
          headers: {
            'Retry-After': rateLimitResult.resetIn.toString(),
            'X-RateLimit-Remaining': rateLimitResult.remaining.toString(),
          }
        }
      )
    }

    const body = await request.json()

    // Bot check before any calendar write or email send. This endpoint is
    // public: the attendee booking a meeting is never signed in.
    const turnstile = await verifyTurnstile(body?.[TURNSTILE_TOKEN_FIELD], clientId)
    if (!turnstile.ok) {
      return turnstileRejection(turnstile, `booking from ${clientId}`)
    }

    // Validate request with comprehensive checks
    const validation = validateBookingRequest(body)
    if (!validation.valid || !validation.data) {
      return NextResponse.json(
        { error: 'Validation failed', details: validation.errors },
        { status: 400 }
      )
    }

    const {
      username,
      eventTypeId,
      startTime,
      endTime,
      attendeeName,
      attendeeEmail,
      attendeeTimezone,
      notes,
      intakeAnswers,
      linkCode,
    } = validation.data

    // The service decides the price, so a booking without one cannot be
    // told apart from a free booking on a host who only sells paid work
    if (!eventTypeId) {
      return NextResponse.json(
        { error: 'Validation failed', details: ['eventTypeId: Service is required'] },
        { status: 400 }
      )
    }

    // Default response for when DB is not configured
    let response: BookingResponse = {
      success: true,
      bookingId: `booking_${Date.now()}`,
      message: 'Booking created successfully',
    }

    // If Supabase is configured, do the full flow
    if (supabaseAdmin) {
      // 1. Find the user by username
      const { data: user, error: userError } = await supabaseAdmin
        .from('users')
        .select('id, email, name, timezone, username, stripe_account_id')
        .eq('username', username)
        .single()
      
      if (userError || !user) {
        console.error('User not found:', userError)
        return NextResponse.json(
          { error: 'User not found' },
          { status: 404 }
        )
      }

      // 2. The service, from this host's own active services only
      const { data: eventType } = await supabaseAdmin
        .from('event_types')
        .select('*')
        .eq('id', eventTypeId)
        .eq('user_id', user.id)
        .eq('is_active', true)
        .maybeSingle()

      if (!eventType) {
        return NextResponse.json({ error: 'Service not found' }, { status: 404 })
      }

      // A booking runs exactly as long as its service, so a paid service
      // cannot be stretched past the time its price covers
      const durationMinutes = Math.round(
        (new Date(endTime).getTime() - new Date(startTime).getTime()) / 60000
      )
      if (durationMinutes !== eventType.duration_minutes) {
        return NextResponse.json(
          { error: 'This time does not match the length of the service' },
          { status: 400 }
        )
      }

      const storedLinkCode = await knownLinkCode(supabaseAdmin, user.id, linkCode)

      // 2.5 Validate the slot is still available (prevent double-bookings)
      // Use ensureAvailabilityRules to create defaults if user has none
      const availabilityRules = await ensureAvailabilityRules(supabaseAdmin, user.id)
      
      const { data: calendarAccounts } = await supabaseAdmin
        .from('calendar_accounts')
        .select('*')
        .eq('user_id', user.id)
        .eq('include_in_availability', true)
      
      const { data: settings } = await supabaseAdmin
        .from('user_settings')
        .select('*')
        .eq('user_id', user.id)
        .single()

      const validAccounts: CalendarAccount[] = (calendarAccounts || []).map(ca => ({
        id: ca.id,
        user_id: ca.user_id,
        provider: ca.provider,
        provider_account_id: ca.provider_account_id,
        account_email: ca.account_email,
        access_token: decryptToken(ca.access_token),
        refresh_token: decryptToken(ca.refresh_token) || undefined,
        expires_at: ca.expires_at || undefined,
        scope: ca.scope || undefined,
        calendar_id: ca.calendar_id || 'primary',
        calendar_name: ca.calendar_name || undefined,
        is_primary: ca.is_primary || false,
        include_in_availability: ca.include_in_availability ?? true,
        write_to_calendar: ca.write_to_calendar ?? false,
        disconnected_at: ca.disconnected_at ?? null,
        created_at: ca.created_at,
      }))

      const validRules: AvailabilityRule[] = (availabilityRules || []).map(r => ({
        id: r.id,
        user_id: r.user_id,
        name: r.name || 'Default',
        weekday: r.weekday,
        start_time: r.start_time,
        end_time: r.end_time,
        is_active: r.is_active ?? true,
        created_at: r.created_at || new Date().toISOString(),
      }))

      // Times we already hold or have booked count as taken. A hold that ran
      // out is let go first so it cannot block anyone.
      await releaseExpiredHolds(supabaseAdmin, user.id)
      const bookedPeriods = await fetchBookedPeriods(
        supabaseAdmin,
        user.id,
        new Date(startTime),
        new Date(endTime)
      )

      const slotCheck = await validateSlot({
        slotStart: new Date(startTime),
        slotEnd: new Date(endTime),
        calendarAccounts: validAccounts,
        availabilityRules: validRules,
        timezone: user.timezone || 'America/Chicago',
        minNoticeHours: settings?.min_notice || 0,
        bookedPeriods,
      })

      if (!slotCheck.valid) {
        return NextResponse.json(
          { error: slotCheck.reason || 'This time slot is no longer available' },
          { status: 409 } // Conflict
        )
      }

      // 3. A paid service: hold the time and send the visitor to Checkout.
      // Nothing is confirmed, mailed or put on a calendar until Stripe says
      // the payment went through.
      if (isPaidEventType(eventType)) {
        const paid = await startPaidBooking(supabaseAdmin, {
          host: {
            id: user.id,
            email: user.email,
            username: user.username || username,
            stripe_account_id: user.stripe_account_id,
          },
          eventType,
          startTime,
          endTime,
          durationMinutes,
          attendeeName,
          attendeeEmail,
          attendeeTimezone,
          notes,
          intakeAnswers,
          linkCode: storedLinkCode,
          baseUrl: resolveBaseUrl(request),
        })

        if (!paid.ok) {
          return NextResponse.json({ error: paid.error }, { status: paid.status })
        }

        return NextResponse.json({
          success: true,
          bookingId: paid.bookingId,
          message: 'Payment needed to confirm this booking',
          checkoutUrl: paid.checkoutUrl,
          paymentPending: true,
        } satisfies BookingResponse)
      }

      // 4. A free booking is confirmed on the spot
      const cancellationToken = randomBytes(32).toString('hex')
      const rescheduleToken = randomBytes(32).toString('hex')
      const { data: booking, error: bookingError } = await supabaseAdmin
        .from('bookings')
        .insert({
          user_id: user.id,
          event_type_id: eventTypeId || null,
          attendee_name: attendeeName,
          attendee_email: attendeeEmail,
          attendee_timezone: attendeeTimezone || null,
          start_time: startTime,
          end_time: endTime,
          duration_minutes: durationMinutes,
          notes: notes || null,
          ...(intakeAnswers ? { intake_answers: intakeAnswers } : {}),
          ...(storedLinkCode ? { link_code: storedLinkCode } : {}),
          status: 'confirmed',
          cancellation_token: cancellationToken,
          reschedule_token: rescheduleToken,
          external_status: 'pending',
          external_retry_count: 0,
        })
        .select()
        .single()
      
      if (bookingError || !booking) {
        if (bookingError?.code === DOUBLE_BOOKING_CODE) {
          return NextResponse.json({ error: TIME_TAKEN_MESSAGE }, { status: 409 })
        }
        console.error('Error creating booking:', bookingError)
        return NextResponse.json({ error: 'Failed to create booking' }, { status: 500 })
      }

      // 5. Calendar event, emails, analytics, follow-up draft, webhooks
      const confirmed = await finalizeBooking(supabaseAdmin, {
        host: user,
        booking,
        eventTypeId: eventTypeId || null,
        eventTypeName: eventType?.name || null,
        userAgent: request.headers.get('user-agent') || undefined,
      })

      response = {
        success: true,
        bookingId: booking.id,
        message: confirmed.warnings.length > 0 
          ? 'Booking created with warnings' 
          : 'Booking created successfully',
        meetLink: confirmed.meetLink,
        location: confirmed.location,
        calendarEventId: confirmed.calendarEventId,
        warnings: confirmed.warnings.length > 0 ? confirmed.warnings : undefined,
      }

      console.log('Booking created:', {
        bookingId: booking.id,
        calendarEventId: confirmed.calendarEventId,
        attendeeEmail,
        hostEmail: user.email,
      })
    }

    return NextResponse.json(response)
  } catch (error) {
    console.error('Error creating booking:', error)
    return NextResponse.json(
      { error: 'Failed to create booking' },
      { status: 500 }
    )
  }
}

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions)
  
  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const bookingId = searchParams.get('id')

  if (!bookingId) {
    return NextResponse.json(
      { error: 'Booking ID required' },
      { status: 400 }
    )
  }

  if (!supabaseAdmin) {
    return NextResponse.json({
      id: bookingId,
      status: 'confirmed',
    })
  }

  const { data: booking, error } = await supabaseAdmin
    .from('bookings')
    .select(`
      *,
      event_types (name, duration_minutes, color),
      users (name, email, username)
    `)
    .eq('id', bookingId)
    .eq('user_id', session.user.id)
    .single()

  if (error || !booking) {
    return NextResponse.json(
      { error: 'Booking not found' },
      { status: 404 }
    )
  }

  return NextResponse.json(booking)
}
