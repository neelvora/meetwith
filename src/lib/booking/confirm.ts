import type { SupabaseClient } from '@supabase/supabase-js'
import { createCalendarEvent } from '@/lib/calendar/googleClient'
import { sendBookingEmails } from '@/lib/email'
import { reportEmailResult } from '@/lib/email/send'
import { displayName, loadBusinessName } from '@/lib/branding'
import { trackBookingEvent } from '@/lib/analytics'
import { generateAndStoreFollowUp } from '@/lib/ai/followUp'
import { sendWebhook, buildBookingCreatedPayload } from '@/lib/webhooks'
import { decryptToken } from '@/lib/crypto'
import { describeLocation, isGoogleMeet } from '@/lib/location'
import type { CalendarAccount } from '@/types'

export interface ConfirmHost {
  id: string
  email: string
  name?: string | null
  timezone?: string | null
}

export interface ConfirmBooking {
  id: string
  start_time: string
  end_time: string
  duration_minutes: number
  attendee_name: string
  attendee_email: string
  attendee_timezone?: string | null
  notes?: string | null
  payment_status?: string | null
  intake_answers?: Array<{ question: string; answer: string }> | null
}

export interface ConfirmResult {
  meetLink?: string
  /** Where the meeting happens, as the visitor's email names it */
  location?: string
  calendarEventId?: string
  externalStatus: 'created' | 'failed' | 'not_applicable'
  warnings: string[]
}

export function buildCalendarEventText(booking: ConfirmBooking, eventTypeName?: string | null) {
  const summary = eventTypeName
    ? `${eventTypeName} - ${booking.attendee_name}`
    : `Meeting with ${booking.attendee_name}`

  const description = `
Booked via MeetWith

Attendee: ${booking.attendee_name}
Email: ${booking.attendee_email}
${booking.notes ? `\nNotes: ${booking.notes}` : ''}
${booking.attendee_timezone ? `\nAttendee Timezone: ${booking.attendee_timezone}` : ''}

---
Manage this booking at https://www.meetwith.dev/dashboard
  `.trim()

  return { summary, description }
}

async function loadServiceDetails(db: SupabaseClient, eventTypeId?: string | null) {
  if (!eventTypeId) return null
  const { data, error } = await db
    .from('event_types')
    .select('deliverable, delivery_time, location_type, location_value')
    .eq('id', eventTypeId)
    .maybeSingle()
  if (error) {
    console.error('Error loading service details for the confirmation:', error)
    return null
  }
  return data as {
    deliverable?: string | null
    delivery_time?: string | null
    location_type?: string | null
    location_value?: string | null
  } | null
}

/** What the buyer paid, from the succeeded payment on the booking. */
async function loadPaidAmount(db: SupabaseClient, bookingId: string) {
  const { data, error } = await db
    .from('payments')
    .select('amount_cents, currency')
    .eq('booking_id', bookingId)
    .eq('status', 'succeeded')
    .limit(1)
  const row = (data as Array<{ amount_cents: number; currency: string | null }> | null)?.[0]
  if (error || !row || typeof row.amount_cents !== 'number') {
    if (error) console.error('Error loading the payment for the confirmation:', error)
    return null
  }
  return { amountCents: row.amount_cents, currency: row.currency || 'usd' }
}

/**
 * Everything that happens once a booking is definitely on: the calendar
 * event, the two emails, analytics, the follow-up draft and webhooks. A free
 * booking gets here straight from the form; a paid one only once Stripe says
 * the payment went through. The booking row must already exist.
 */
export async function finalizeBooking(
  db: SupabaseClient,
  {
    host,
    booking,
    eventTypeId,
    eventTypeName,
    userAgent,
  }: {
    host: ConfirmHost
    booking: ConfirmBooking
    eventTypeId?: string | null
    eventTypeName?: string | null
    userAgent?: string
  }
): Promise<ConfirmResult> {
  const warnings: string[] = []
  let meetLink: string | undefined
  let calendarEventId: string | undefined
  let externalStatus: ConfirmResult['externalStatus'] = 'not_applicable'
  let externalError: string | undefined

  const service = await loadServiceDetails(db, eventTypeId)
  const onGoogleMeet = isGoogleMeet(service?.location_type)
  const location = service ? describeLocation(service.location_type, service.location_value) : null

  const { data: calendarAccount } = await db
    .from('calendar_accounts')
    .select('*')
    .eq('user_id', host.id)
    .eq('write_to_calendar', true)
    .single()

  if (calendarAccount) {
    const account: CalendarAccount = {
      id: calendarAccount.id,
      user_id: calendarAccount.user_id,
      provider: calendarAccount.provider,
      provider_account_id: calendarAccount.provider_account_id,
      account_email: calendarAccount.account_email,
      access_token: decryptToken(calendarAccount.access_token),
      refresh_token: decryptToken(calendarAccount.refresh_token) || undefined,
      expires_at: calendarAccount.expires_at || undefined,
      scope: calendarAccount.scope || undefined,
      calendar_id: calendarAccount.calendar_id || 'primary',
      calendar_name: calendarAccount.calendar_name || undefined,
      is_primary: calendarAccount.is_primary || false,
      include_in_availability: calendarAccount.include_in_availability ?? true,
      write_to_calendar: calendarAccount.write_to_calendar ?? false,
      created_at: calendarAccount.created_at,
    }

    const text = buildCalendarEventText(booking, eventTypeName)

    try {
      const calendarEvent = await createCalendarEvent(
        account,
        calendarAccount.calendar_id || 'primary',
        {
          summary: text.summary,
          description: text.description,
          start: new Date(booking.start_time),
          end: new Date(booking.end_time),
          attendees: [booking.attendee_email],
          ...(onGoogleMeet ? { conferenceDataVersion: 1 } : {}),
        }
      )

      if (calendarEvent) {
        calendarEventId = calendarEvent.id
        externalStatus = 'created'
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const conferenceData = (calendarEvent as any).conferenceData
        if (onGoogleMeet && conferenceData?.entryPoints) {
          const videoEntry = conferenceData.entryPoints.find(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (ep: any) => ep.entryPointType === 'video'
          )
          meetLink = videoEntry?.uri
        }
      } else {
        externalStatus = 'failed'
        externalError = 'Calendar event creation returned empty result'
        warnings.push('Calendar event could not be created, but booking was saved')
      }
    } catch (calendarError) {
      console.error('Calendar event creation failed:', calendarError)
      externalStatus = 'failed'
      externalError = calendarError instanceof Error ? calendarError.message : 'Unknown calendar error'
      warnings.push('Calendar event could not be created, but booking was saved')
    }
  }

  const { error: updateError } = await db
    .from('bookings')
    .update({
      external_event_id: calendarEventId || null,
      location: meetLink || null,
      external_status: externalStatus,
      external_error: externalError || null,
    })
    .eq('id', booking.id)

  if (updateError) {
    console.error('Error recording calendar result on booking:', updateError)
  }

  const businessName = await loadBusinessName(db, host.id)
  const payment = booking.payment_status === 'succeeded' ? await loadPaidAmount(db, booking.id) : null

  const emailResult = await sendBookingEmails({
    businessName,
    hostName: displayName({ name: host.name, business_name: businessName }, 'Host'),
    hostEmail: host.email,
    attendeeName: booking.attendee_name,
    attendeeEmail: booking.attendee_email,
    eventName: eventTypeName || 'Meeting',
    startTime: new Date(booking.start_time),
    endTime: new Date(booking.end_time),
    duration: booking.duration_minutes,
    timezone: host.timezone || 'America/Chicago',
    attendeeTimezone: booking.attendee_timezone || null,
    meetLink,
    location,
    notes: booking.notes || undefined,
    bookingId: booking.id,
    calendarInvite: Boolean(calendarEventId),
    paidCents: payment?.amountCents ?? null,
    currency: payment?.currency ?? null,
    deliverable: service?.deliverable || null,
    deliveryTime: service?.delivery_time || null,
    intakeAnswers: booking.intake_answers || null,
  })
  reportEmailResult('booking confirmation', emailResult)

  await trackBookingEvent({
    userId: host.id,
    eventType: 'booking_created',
    bookingId: booking.id,
    eventData: {
      eventTypeId: eventTypeId || null,
      duration: booking.duration_minutes,
      attendeeTimezone: booking.attendee_timezone || null,
    },
    userAgent,
  })

  generateAndStoreFollowUp({
    bookingId: booking.id,
    hostName: host.name || 'Host',
    attendeeName: booking.attendee_name,
    meetingTitle: eventTypeName || 'Meeting',
  }).catch((err) => console.error('Follow-up generation error:', err))

  sendWebhook(host.id, 'booking.created', buildBookingCreatedPayload({
    id: booking.id,
    attendee_name: booking.attendee_name,
    attendee_email: booking.attendee_email,
    start_time: booking.start_time,
    end_time: booking.end_time,
    duration_minutes: booking.duration_minutes,
    event_type_name: eventTypeName || undefined,
    location: meetLink,
    notes: booking.notes || undefined,
  })).catch((err) => console.error('Webhook error:', err))

  return { meetLink, location: location || undefined, calendarEventId, externalStatus, warnings }
}
