import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase/server'
import { updateCalendarEvent } from '@/lib/calendar/googleClient'
import { sendRescheduleEmails } from '@/lib/email'
import { validateSlot } from '@/lib/availability/validateSlot'
import { bookingTimeErrors } from '@/lib/booking/validateRequest'
import { fetchBookedPeriods, releaseExpiredHolds } from '@/lib/booking/holds'
import { checkRateLimit, getClientId, RATE_LIMITS } from '@/lib/rateLimit'
import { sendWebhook, buildBookingRescheduledPayload } from '@/lib/webhooks'
import type { CalendarAccount, AvailabilityRule } from '@/types'
import { decryptToken } from '@/lib/crypto'
import { reportEmailResult } from '@/lib/email/send'
import { displayName, loadBusinessName } from '@/lib/branding'
import { isGoogleMeet } from '@/lib/location'

/** Only a confirmed meeting that has not started yet can be moved. */
function rescheduleRefusal(booking: { status: string | null; start_time: string }): string | null {
  if (booking.status === 'cancelled') return 'This booking has been cancelled'
  if (booking.status !== 'confirmed') return 'This booking cannot be rescheduled'
  if (new Date(booking.start_time).getTime() <= Date.now()) return 'This meeting has already started'
  return null
}

// GET: Validate reschedule token and return booking info
export async function GET(request: NextRequest) {
  // Rate limit public token lookups
  const clientId = getClientId(request)
  const rateLimitResult = checkRateLimit(`reschedule:${clientId}`, RATE_LIMITS.api)
  
  if (!rateLimitResult.success) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.', retryAfter: rateLimitResult.resetIn },
      { status: 429, headers: { 'Retry-After': rateLimitResult.resetIn.toString() } }
    )
  }

  const { searchParams } = new URL(request.url)
  const token = searchParams.get('token')

  if (!token) {
    return NextResponse.json({ error: 'Reschedule token required' }, { status: 400 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
  }

  const { data: booking, error } = await supabaseAdmin
    .from('bookings')
    .select(`
      id,
      attendee_name,
      attendee_email,
      attendee_timezone,
      start_time,
      end_time,
      duration_minutes,
      status,
      reschedule_count,
      event_types (id, name, duration_minutes, slug),
      users (id, username, name, email, timezone)
    `)
    .eq('reschedule_token', token)
    .single()

  if (error || !booking) {
    return NextResponse.json({ error: 'Invalid or expired reschedule link' }, { status: 404 })
  }

  const refusal = rescheduleRefusal(booking)
  if (refusal) {
    return NextResponse.json({ error: refusal }, { status: 400 })
  }

  // Limit reschedules (e.g., max 3 times)
  if (booking.reschedule_count && booking.reschedule_count >= 3) {
    return NextResponse.json({ error: 'Maximum reschedule limit reached' }, { status: 400 })
  }

  // Extract user data (Supabase returns as object for single join)
  const userData = booking.users as unknown as { id: string; username: string; name: string; email: string; timezone: string } | null

  return NextResponse.json({
    booking: {
      id: booking.id,
      attendeeName: booking.attendee_name,
      attendeeEmail: booking.attendee_email,
      attendeeTimezone: booking.attendee_timezone,
      currentStartTime: booking.start_time,
      currentEndTime: booking.end_time,
      durationMinutes: booking.duration_minutes,
      rescheduleCount: booking.reschedule_count || 0,
    },
    eventType: booking.event_types,
    host: {
      username: userData?.username,
      name: userData?.name,
      timezone: userData?.timezone,
    },
  })
}

// POST: Reschedule the booking to a new time
export async function POST(request: NextRequest) {
  // Rate limit reschedule attempts
  const clientId = getClientId(request)
  const rateLimitResult = checkRateLimit(`reschedule:${clientId}`, RATE_LIMITS.booking)
  
  if (!rateLimitResult.success) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again later.', retryAfter: rateLimitResult.resetIn },
      { status: 429, headers: { 'Retry-After': rateLimitResult.resetIn.toString() } }
    )
  }

  try {
    const body = await request.json()
    const { token, newStartTime, newEndTime } = body

    if (!token || typeof newStartTime !== 'string' || typeof newEndTime !== 'string') {
      return NextResponse.json(
        { error: 'Token, newStartTime, and newEndTime are required' },
        { status: 400 }
      )
    }

    const newStart = new Date(newStartTime)
    const newEnd = new Date(newEndTime)
    if (isNaN(newStart.getTime()) || isNaN(newEnd.getTime())) {
      return NextResponse.json({ error: 'Invalid date format' }, { status: 400 })
    }

    if (!supabaseAdmin) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
    }

    // Get the original booking
    const { data: booking, error: bookingError } = await supabaseAdmin
      .from('bookings')
      .select(`
        *,
        event_types (id, name, duration_minutes, slug, buffer_before, buffer_after, min_notice_hours, location_type),
        users (id, username, name, email, timezone)
      `)
      .eq('reschedule_token', token)
      .single()

    if (bookingError || !booking) {
      return NextResponse.json({ error: 'Invalid or expired reschedule link' }, { status: 404 })
    }

    const refusal = rescheduleRefusal(booking)
    if (refusal) {
      return NextResponse.json({ error: refusal }, { status: 400 })
    }

    if (booking.reschedule_count && booking.reschedule_count >= 3) {
      return NextResponse.json({ error: 'Maximum reschedule limit reached' }, { status: 400 })
    }

    // The meeting keeps the length it was booked at, even if the host has
    // since changed the service. The new time follows the same rules as a new booking.
    const lengthMinutes: number = booking.duration_minutes ?? Math.round(
      (new Date(booking.end_time).getTime() - new Date(booking.start_time).getTime()) / 60000
    )
    if (Math.round((newEnd.getTime() - newStart.getTime()) / 60000) !== lengthMinutes) {
      return NextResponse.json(
        { error: 'This time does not match the length of the booking' },
        { status: 400 }
      )
    }

    const timeErrors = bookingTimeErrors(newStart, newEnd)
    if (timeErrors.length > 0) {
      return NextResponse.json({ error: 'Validation failed', details: timeErrors }, { status: 400 })
    }

    // Extract user data (Supabase returns as object for single join)
    const userData = booking.users as unknown as { id: string; username: string; name: string; email: string; timezone: string } | null
    const userId = userData?.id || booking.user_id

    // Validate the new slot is available
    const { data: availabilityRules } = await supabaseAdmin
      .from('availability_rules')
      .select('*')
      .eq('user_id', userId)
      .eq('is_active', true)

    const { data: calendarAccounts } = await supabaseAdmin
      .from('calendar_accounts')
      .select('*')
      .eq('user_id', userId)
      .eq('include_in_availability', true)

    const { data: settings } = await supabaseAdmin
      .from('user_settings')
      .select('*')
      .eq('user_id', userId)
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

    await releaseExpiredHolds(supabaseAdmin, userId)
    const bookedPeriods = await fetchBookedPeriods(
      supabaseAdmin,
      userId,
      newStart,
      newEnd
    )

    const validation = await validateSlot({
      slotStart: newStart,
      slotEnd: newEnd,
      calendarAccounts: validAccounts,
      availabilityRules: validRules,
      timezone: userData?.timezone || 'America/Chicago',
      minNoticeHours: settings?.min_notice || booking.event_types?.min_notice_hours || 0,
      excludeBookingId: booking.id, // Exclude the current booking from conflict check
      bookedPeriods,
    })

    if (!validation.valid) {
      return NextResponse.json(
        { error: validation.reason || 'This time slot is not available' },
        { status: 409 }
      )
    }

    // Generate new tokens for the rescheduled booking
    const newCancellationToken = randomBytes(32).toString('hex')
    const newRescheduleToken = randomBytes(32).toString('hex')

    // The write matches this link and a confirmed booking, so a second request
    // sent at the same time, or one that lands after a cancel, changes nothing
    const { data: updatedBooking, error: updateError } = await supabaseAdmin
      .from('bookings')
      .update({
        start_time: newStart.toISOString(),
        end_time: newEnd.toISOString(),
        duration_minutes: lengthMinutes,
        cancellation_token: newCancellationToken,
        reschedule_token: newRescheduleToken,
        reschedule_count: (booking.reschedule_count || 0) + 1,
        rescheduled_from_id: booking.id,
        updated_at: new Date().toISOString(),
      })
      .eq('id', booking.id)
      .eq('reschedule_token', token)
      .eq('status', 'confirmed')
      .select()
      .maybeSingle()

    if (updateError) {
      console.error('Error updating booking:', updateError)
      return NextResponse.json({ error: 'Failed to reschedule booking' }, { status: 500 })
    }

    if (!updatedBooking) {
      return NextResponse.json(
        { error: 'This booking changed while it was being moved. Open the newest link to try again.' },
        { status: 409 }
      )
    }

    // Get write calendar for updating the event
    const { data: writeCalendar } = await supabaseAdmin
      .from('calendar_accounts')
      .select('*')
      .eq('user_id', userId)
      .eq('write_to_calendar', true)
      .single()

    let newMeetLink = booking.location

    // Update or create calendar event
    if (writeCalendar && booking.external_event_id) {
      const account: CalendarAccount = {
        id: writeCalendar.id,
        user_id: writeCalendar.user_id,
        provider: writeCalendar.provider,
        provider_account_id: writeCalendar.provider_account_id,
        account_email: writeCalendar.account_email,
        access_token: decryptToken(writeCalendar.access_token),
        refresh_token: decryptToken(writeCalendar.refresh_token) || undefined,
        expires_at: writeCalendar.expires_at || undefined,
        scope: writeCalendar.scope || undefined,
        calendar_id: writeCalendar.calendar_id || 'primary',
        calendar_name: writeCalendar.calendar_name || undefined,
        is_primary: writeCalendar.is_primary || false,
        include_in_availability: writeCalendar.include_in_availability ?? true,
        write_to_calendar: writeCalendar.write_to_calendar ?? false,
        created_at: writeCalendar.created_at,
      }

      try {
        // Try to update the existing event
        const updatedEvent = await updateCalendarEvent(
          account,
          writeCalendar.calendar_id || 'primary',
          booking.external_event_id,
          {
            start: new Date(newStartTime),
            end: new Date(newEndTime),
          }
        )

        if (updatedEvent) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const conferenceData = (updatedEvent as any).conferenceData
          if (conferenceData?.entryPoints) {
            const videoEntry = conferenceData.entryPoints.find(
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (ep: any) => ep.entryPointType === 'video'
            )
            if (videoEntry?.uri) {
              newMeetLink = videoEntry.uri
            }
          }
        }
      } catch (calError) {
        console.error('Error updating calendar event:', calError)
        // Continue with the reschedule even if calendar update fails
      }
    }

    if (newMeetLink !== booking.location) {
      const { error: linkError } = await supabaseAdmin
        .from('bookings')
        .update({ location: newMeetLink })
        .eq('id', booking.id)
      if (linkError) console.error('Error saving the new Meet link:', linkError)
    }

    // An older booking of a phone or in person service can still hold a Meet link
    const visitorMeetLink = isGoogleMeet(booking.event_types?.location_type) ? newMeetLink || undefined : undefined

    // Send reschedule notification emails
    const businessName = await loadBusinessName(supabaseAdmin, userId)
    const rescheduleEmails = await sendRescheduleEmails({
      businessName,
      hostName: displayName({ name: userData?.name, business_name: businessName }, 'Host'),
      hostEmail: userData?.email || '',
      attendeeName: booking.attendee_name,
      attendeeEmail: booking.attendee_email,
      eventName: booking.event_types?.name || 'Meeting',
      oldStartTime: new Date(booking.start_time),
      oldEndTime: new Date(booking.end_time),
      newStartTime: new Date(newStartTime),
      newEndTime: new Date(newEndTime),
      timezone: userData?.timezone || 'America/Chicago',
      meetLink: visitorMeetLink,
      bookingId: booking.id,
    })
    reportEmailResult('booking reschedule', rescheduleEmails)

    // Send webhook notification (async, non-blocking)
    const hostId = userData?.id || booking.user_id
    if (hostId) {
      sendWebhook(hostId, 'booking.rescheduled', buildBookingRescheduledPayload({
        id: booking.id,
        attendee_name: booking.attendee_name,
        attendee_email: booking.attendee_email,
        old_start_time: booking.start_time,
        old_end_time: booking.end_time,
        new_start_time: newStart.toISOString(),
        new_end_time: newEnd.toISOString(),
      })).catch(err => console.error('Webhook error:', err))
    }

    return NextResponse.json({
      success: true,
      message: 'Booking rescheduled successfully',
      booking: {
        id: updatedBooking.id,
        startTime: updatedBooking.start_time,
        endTime: updatedBooking.end_time,
        meetLink: visitorMeetLink ?? null,
      },
    })
  } catch (error) {
    console.error('Error rescheduling booking:', error)
    return NextResponse.json(
      { error: 'Failed to reschedule booking' },
      { status: 500 }
    )
  }
}
