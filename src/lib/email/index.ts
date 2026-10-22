import { deliverEmail, emailConfigured } from './transport'
import { escapeHtml } from '@/lib/spamGuard'
import { senderFor } from '@/lib/branding'
import { formatCents } from '@/lib/payments/price'

if (!emailConfigured()) {
  console.warn('RESEND_API_KEY not set - email features disabled')
}

interface BookingDetails {
  businessName?: string | null
  /** The business name when set, else the owner's name */
  hostName: string
  hostEmail: string
  attendeeName: string
  attendeeEmail: string
  eventName: string
  startTime: Date
  endTime: Date
  duration: number
  /** The owner's timezone, used in the owner's email */
  timezone?: string
  /** The visitor's timezone, used in the visitor's email when known */
  attendeeTimezone?: string | null
  meetLink?: string
  /** Where the meeting happens, in the visitor's words, e.g. "Phone call" */
  location?: string | null
  notes?: string
  bookingId: string
  /** True only when a calendar event was created for the booking */
  calendarInvite?: boolean
  /** Set only for a booking whose payment went through */
  paidCents?: number | null
  currency?: string | null
  deliverable?: string | null
  deliveryTime?: string | null
  intakeAnswers?: Array<{ question: string; answer: string }> | null
}

function formatDateTime(date: Date, timezone: string = 'America/Chicago'): string {
  return date.toLocaleString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: timezone,
    timeZoneName: 'short',
  })
}

function validTimezone(timezone: string | null | undefined, fallback: string): string {
  if (!timezone) return fallback
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone })
    return timezone
  } catch {
    return fallback
  }
}

/** "Tuesday, March 4, 2030", "10:00 AM" and "CST" for one moment in one timezone. */
function whenParts(date: Date, timezone: string) {
  const day = date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: timezone,
  })
  const time = date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: timezone,
  })
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'short' })
    .formatToParts(date)
    .find(part => part.type === 'timeZoneName')?.value || timezone
  return { day, time, zone }
}

export function attendeeConfirmationSubject(details: Pick<BookingDetails, 'eventName' | 'startTime' | 'timezone' | 'attendeeTimezone'>): string {
  const timezone = validTimezone(details.attendeeTimezone, details.timezone || 'America/Chicago')
  const date = details.startTime.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: timezone,
  })
  return `Confirmed: ${details.eventName} on ${date}`
}

/**
 * The visitor's acknowledgement for a booking, from the business: what was
 * booked, what happens next, and to reply to this email to change it.
 */
export function attendeeConfirmationEmail(details: BookingDetails): string {
  const timezone = validTimezone(details.attendeeTimezone, details.timezone || 'America/Chicago')
  const { day, time, zone } = whenParts(details.startTime, timezone)
  const safeBusiness = escapeHtml(details.hostName)
  const paragraph = 'margin: 0 0 16px 0; color: #d1d5db; font-size: 15px; line-height: 1.6;'
  const paid = typeof details.paidCents === 'number'
    ? formatCents(details.paidCents, details.currency || 'usd')
    : null

  return `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Booking confirmed</title>
          </head>
          <body style="margin: 0; padding: 0; background-color: #0f0f0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
            <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
              <tr>
                <td>
                  <div style="text-align: center; margin-bottom: 32px;">
                    <h1 style="margin: 0; font-size: 24px; font-weight: 700; color: #ffffff;">${safeBusiness}</h1>
                  </div>

                  <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.02)); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; padding: 32px;">
                    <p style="${paragraph}">Hi ${escapeHtml(details.attendeeName)},</p>
                    <p style="${paragraph}">You are booked. ${escapeHtml(details.eventName)} on ${escapeHtml(day)} at ${escapeHtml(time)} (${escapeHtml(zone)}).</p>
                    ${paid ? `<p style="${paragraph}">Paid: ${escapeHtml(paid)}.</p>` : ''}
                    ${details.location ? `<p style="${paragraph}">Location: ${escapeHtml(details.location)}.</p>` : ''}
                    <p style="${paragraph}">${details.calendarInvite
                      ? 'A calendar invitation is on its way to this address.'
                      : 'We will send the meeting details to this address before the time.'}</p>
                    ${details.deliverable ? `<p style="${paragraph}">What you get: ${escapeHtml(details.deliverable)}.${details.deliveryTime ? ` Delivery: ${escapeHtml(details.deliveryTime)}.` : ''}</p>` : ''}

                    ${details.meetLink ? `
                    <div style="text-align: center; margin-bottom: 16px;">
                      <a href="${escapeHtml(details.meetLink)}" style="display: inline-block; padding: 14px 32px; background: linear-gradient(135deg, #8b5cf6, #7c3aed); color: #ffffff; text-decoration: none; font-weight: 600; font-size: 16px; border-radius: 12px;">
                        Join Google Meet
                      </a>
                    </div>
                    ` : ''}

                    ${details.notes ? `
                    <div style="background: rgba(139, 92, 246, 0.1); border: 1px solid rgba(139, 92, 246, 0.2); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
                      <p style="margin: 0 0 4px 0; color: #a78bfa; font-size: 12px; font-weight: 600; text-transform: uppercase;">Your notes</p>
                      <p style="margin: 0; color: #d1d5db; font-size: 14px; white-space: pre-wrap;">${escapeHtml(details.notes)}</p>
                    </div>
                    ` : ''}

                    <p style="${paragraph}">Need to change the time? Reply to this email.</p>
                    <p style="margin: 0; color: #ffffff; font-size: 15px;">${safeBusiness}</p>
                  </div>

                  <div style="text-align: center; margin-top: 32px;">
                    <p style="color: #4b5563; font-size: 11px; margin: 0;">
                      Powered by <a href="https://meetwith.dev" style="color: #8b5cf6; text-decoration: none;">MeetWith</a>
                    </p>
                  </div>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `
}

/**
 * Send confirmation email to the attendee
 */
export async function sendAttendeeConfirmation(details: BookingDetails): Promise<boolean> {
  if (!emailConfigured()) {
    console.log('Email skipped (Resend not configured):', details.attendeeEmail)
    return false
  }

  try {
    const { error } = await deliverEmail({
      from: senderFor(details.businessName),
      to: details.attendeeEmail,
      replyTo: details.hostEmail || undefined,
      subject: attendeeConfirmationSubject(details),
      html: attendeeConfirmationEmail(details),
    })

    if (error) {
      console.error('Error sending attendee email:', error)
      return false
    }

    return true
  } catch (error) {
    console.error('Error sending attendee email:', error)
    return false
  }
}

function hostRow(label: string, value: string): string {
  return `
                        <tr>
                          <td style="padding: 8px 0;">
                            <span style="color: #9ca3af; font-size: 14px;">${label}</span>
                          </td>
                          <td style="padding: 8px 0; text-align: right;">
                            ${value}
                          </td>
                        </tr>`
}

/**
 * Send notification email to the host
 */
export async function sendHostNotification(details: BookingDetails): Promise<boolean> {
  if (!emailConfigured()) {
    console.log('Email skipped (Resend not configured):', details.hostEmail)
    return false
  }

  const answers = (details.intakeAnswers || []).filter(a => a.question && a.answer)
  const paid = typeof details.paidCents === 'number'
    ? formatCents(details.paidCents, details.currency || 'usd')
    : null

  try {
    const { error } = await deliverEmail({
      from: senderFor(details.businessName),
      to: details.hostEmail,
      subject: `New booking: ${details.eventName} with ${details.attendeeName}`,
      html: `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>New Booking</title>
          </head>
          <body style="margin: 0; padding: 0; background-color: #0f0f0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
            <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
              <tr>
                <td>
                  <!-- Logo -->
                  <div style="text-align: center; margin-bottom: 32px;">
                    <h1 style="margin: 0; font-size: 24px; font-weight: 700; color: #ffffff;">
                      <span style="color: #8b5cf6;">Meet</span>With
                    </h1>
                  </div>
                  
                  <!-- New Booking Badge -->
                  <div style="text-align: center; margin-bottom: 24px;">
                    <div style="display: inline-block; padding: 8px 16px; background: linear-gradient(135deg, rgba(139, 92, 246, 0.2), rgba(139, 92, 246, 0.1)); border: 1px solid rgba(139, 92, 246, 0.3); border-radius: 9999px;">
                      <span style="color: #a78bfa; font-size: 14px; font-weight: 600;">📅 New Booking</span>
                    </div>
                  </div>
                  
                  <!-- Main Content -->
                  <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.02)); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; padding: 32px;">
                    <h2 style="margin: 0 0 8px 0; font-size: 20px; color: #ffffff; text-align: center;">
                      ${escapeHtml(details.attendeeName)}
                    </h2>
                    <p style="margin: 0 0 24px 0; color: #9ca3af; font-size: 14px; text-align: center;">
                      booked ${escapeHtml(details.eventName)}
                    </p>
                    
                    <div style="background: rgba(255, 255, 255, 0.05); border-radius: 12px; padding: 20px; margin-bottom: 24px;">
                      <table width="100%" cellpadding="0" cellspacing="0">
                        ${hostRow('📅 When', `<span style="color: #ffffff; font-size: 14px;">${formatDateTime(details.startTime, details.timezone)}</span>`)}
                        ${hostRow('⏱ Duration', `<span style="color: #ffffff; font-size: 14px;">${details.duration} minutes</span>`)}
                        ${hostRow('📧 Attendee', `<a href="mailto:${escapeHtml(details.attendeeEmail)}" style="color: #8b5cf6; font-size: 14px; text-decoration: none;">${escapeHtml(details.attendeeEmail)}</a>`)}
                        ${paid ? hostRow('💳 Paid', `<span style="color: #ffffff; font-size: 14px;">${escapeHtml(paid)}</span>`) : ''}
                      </table>
                    </div>
                    
                    ${details.meetLink ? `
                    <!-- Join Meeting Button -->
                    <div style="text-align: center; margin-bottom: 24px;">
                      <a href="${escapeHtml(details.meetLink)}" style="display: inline-block; padding: 14px 32px; background: linear-gradient(135deg, #8b5cf6, #7c3aed); color: #ffffff; text-decoration: none; font-weight: 600; font-size: 16px; border-radius: 12px;">
                        Join Google Meet →
                      </a>
                    </div>
                    ` : ''}
                    
                    ${details.notes ? `
                    <div style="background: rgba(139, 92, 246, 0.1); border: 1px solid rgba(139, 92, 246, 0.2); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
                      <p style="margin: 0 0 4px 0; color: #a78bfa; font-size: 12px; font-weight: 600; text-transform: uppercase;">Notes from ${escapeHtml(details.attendeeName)}</p>
                      <p style="margin: 0; color: #d1d5db; font-size: 14px;">${escapeHtml(details.notes)}</p>
                    </div>
                    ` : ''}

                    ${answers.length > 0 ? `
                    <div style="background: rgba(255, 255, 255, 0.05); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
                      <p style="margin: 0 0 8px 0; color: #a78bfa; font-size: 12px; font-weight: 600; text-transform: uppercase;">What they told us</p>
                      ${answers.map(a => `
                      <p style="margin: 0 0 6px 0; font-size: 14px;">
                        <span style="color: #9ca3af;">${escapeHtml(a.question)}</span><br />
                        <span style="color: #ffffff;">${escapeHtml(a.answer)}</span>
                      </p>`).join('')}
                    </div>
                    ` : ''}
                    
                    <!-- Manage Booking -->
                    <div style="text-align: center;">
                      <a href="https://www.meetwith.dev/dashboard" style="color: #8b5cf6; font-size: 14px; text-decoration: none;">
                        Manage in Dashboard →
                      </a>
                    </div>
                  </div>
                  
                  <!-- Footer -->
                  <div style="text-align: center; margin-top: 32px;">
                    <p style="color: #4b5563; font-size: 11px; margin: 0;">
                      Powered by <a href="https://meetwith.dev" style="color: #8b5cf6; text-decoration: none;">MeetWith</a>
                    </p>
                  </div>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    })

    if (error) {
      console.error('Error sending host email:', error)
      return false
    }

    return true
  } catch (error) {
    console.error('Error sending host email:', error)
    return false
  }
}

/**
 * Send both confirmation emails for a booking
 */
export async function sendBookingEmails(details: BookingDetails): Promise<{
  attendeeEmailSent: boolean
  hostEmailSent: boolean
}> {
  const [attendeeEmailSent, hostEmailSent] = await Promise.all([
    sendAttendeeConfirmation(details),
    sendHostNotification(details),
  ])

  return { attendeeEmailSent, hostEmailSent }
}

interface CancellationDetails {
  businessName?: string | null
  hostName: string
  hostEmail: string
  attendeeName: string
  attendeeEmail: string
  eventName: string
  startTime: Date
  endTime: Date
  timezone?: string
  cancelledBy: 'host' | 'attendee'
  reason?: string
}

export async function sendCancellationToAttendee(details: CancellationDetails): Promise<boolean> {
  if (!emailConfigured()) {
    console.log('Email skipped (Resend not configured):', details.attendeeEmail)
    return false
  }

  try {
    const { error } = await deliverEmail({
      from: senderFor(details.businessName),
      to: details.attendeeEmail,
      subject: `Cancelled: ${details.eventName} with ${details.hostName}`,
      html: `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Booking Cancelled</title>
          </head>
          <body style="margin: 0; padding: 0; background-color: #0f0f0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
            <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
              <tr>
                <td>
                  <div style="text-align: center; margin-bottom: 32px;">
                    <h1 style="margin: 0; font-size: 24px; font-weight: 700; color: #ffffff;">${escapeHtml(details.hostName)}</h1>
                  </div>
                  
                  <div style="text-align: center; margin-bottom: 24px;">
                    <div style="display: inline-block; padding: 8px 16px; background: rgba(239, 68, 68, 0.2); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 9999px;">
                      <span style="color: #ef4444; font-size: 14px; font-weight: 600;">✕ Booking Cancelled</span>
                    </div>
                  </div>
                  
                  <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.02)); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; padding: 32px;">
                    <h2 style="margin: 0 0 24px 0; font-size: 20px; color: #ffffff; text-align: center;">
                      ${escapeHtml(details.eventName)}
                    </h2>
                    
                    <p style="color: #9ca3af; font-size: 14px; text-align: center; margin-bottom: 24px;">
                      Your meeting with ${escapeHtml(details.hostName)} on ${formatDateTime(details.startTime, details.timezone)} has been cancelled${details.cancelledBy === 'host' ? ' by the host' : ''}.
                    </p>
                    
                    ${details.reason ? `
                    <div style="background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.2); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
                      <p style="margin: 0 0 4px 0; color: #f87171; font-size: 12px; font-weight: 600; text-transform: uppercase;">Reason</p>
                      <p style="margin: 0; color: #d1d5db; font-size: 14px;">${escapeHtml(details.reason)}</p>
                    </div>
                    ` : ''}
                  </div>
                  
                  <div style="text-align: center; margin-top: 32px;">
                    <p style="color: #4b5563; font-size: 11px; margin: 0;">
                      Powered by <a href="https://meetwith.dev" style="color: #8b5cf6; text-decoration: none;">MeetWith</a>
                    </p>
                  </div>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    })

    if (error) {
      console.error('Error sending cancellation email to attendee:', error)
      return false
    }

    return true
  } catch (error) {
    console.error('Error sending cancellation email to attendee:', error)
    return false
  }
}

export async function sendCancellationToHost(details: CancellationDetails): Promise<boolean> {
  if (!emailConfigured()) {
    console.log('Email skipped (Resend not configured):', details.hostEmail)
    return false
  }

  try {
    const { error } = await deliverEmail({
      from: senderFor(details.businessName),
      to: details.hostEmail,
      subject: `Cancelled: ${details.eventName} with ${details.attendeeName}`,
      html: `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Booking Cancelled</title>
          </head>
          <body style="margin: 0; padding: 0; background-color: #0f0f0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
            <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
              <tr>
                <td>
                  <div style="text-align: center; margin-bottom: 32px;">
                    <h1 style="margin: 0; font-size: 24px; font-weight: 700; color: #ffffff;">
                      <span style="color: #8b5cf6;">Meet</span>With
                    </h1>
                  </div>
                  
                  <div style="text-align: center; margin-bottom: 24px;">
                    <div style="display: inline-block; padding: 8px 16px; background: rgba(239, 68, 68, 0.2); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 9999px;">
                      <span style="color: #ef4444; font-size: 14px; font-weight: 600;">✕ Booking Cancelled</span>
                    </div>
                  </div>
                  
                  <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.02)); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; padding: 32px;">
                    <h2 style="margin: 0 0 8px 0; font-size: 20px; color: #ffffff; text-align: center;">
                      ${escapeHtml(details.attendeeName)}
                    </h2>
                    <p style="margin: 0 0 24px 0; color: #9ca3af; font-size: 14px; text-align: center;">
                      cancelled their ${escapeHtml(details.eventName)}
                    </p>
                    
                    <div style="background: rgba(255, 255, 255, 0.05); border-radius: 12px; padding: 20px;">
                      <table width="100%" cellpadding="0" cellspacing="0">
                        <tr>
                          <td style="padding: 8px 0;">
                            <span style="color: #9ca3af; font-size: 14px;">📅 Was scheduled for</span>
                          </td>
                          <td style="padding: 8px 0; text-align: right;">
                            <span style="color: #ffffff; font-size: 14px;">${formatDateTime(details.startTime, details.timezone)}</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="padding: 8px 0;">
                            <span style="color: #9ca3af; font-size: 14px;">📧 Contact</span>
                          </td>
                          <td style="padding: 8px 0; text-align: right;">
                            <a href="mailto:${escapeHtml(details.attendeeEmail)}" style="color: #8b5cf6; font-size: 14px; text-decoration: none;">${escapeHtml(details.attendeeEmail)}</a>
                          </td>
                        </tr>
                      </table>
                    </div>
                    
                    ${details.reason ? `
                    <div style="background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.2); border-radius: 8px; padding: 16px; margin-top: 16px;">
                      <p style="margin: 0 0 4px 0; color: #f87171; font-size: 12px; font-weight: 600; text-transform: uppercase;">Reason</p>
                      <p style="margin: 0; color: #d1d5db; font-size: 14px;">${escapeHtml(details.reason)}</p>
                    </div>
                    ` : ''}
                  </div>
                  
                  <div style="text-align: center; margin-top: 32px;">
                    <p style="color: #4b5563; font-size: 11px; margin: 0;">
                      Powered by <a href="https://meetwith.dev" style="color: #8b5cf6; text-decoration: none;">MeetWith</a>
                    </p>
                  </div>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    })

    if (error) {
      console.error('Error sending cancellation email to host:', error)
      return false
    }

    return true
  } catch (error) {
    console.error('Error sending cancellation email to host:', error)
    return false
  }
}

export async function sendCancellationEmails(details: CancellationDetails): Promise<{
  attendeeEmailSent: boolean
  hostEmailSent: boolean
}> {
  const [attendeeEmailSent, hostEmailSent] = await Promise.all([
    sendCancellationToAttendee(details),
    sendCancellationToHost(details),
  ])

  return { attendeeEmailSent, hostEmailSent }
}

interface ReminderDetails {
  businessName?: string | null
  attendeeName: string
  attendeeEmail: string
  hostName: string
  eventName: string
  startTime: Date
  duration: number
  timezone?: string
  meetLink?: string
  bookingId: string
}

/**
 * Send reminder email to the attendee before their meeting
 */
export async function sendReminderEmail(details: ReminderDetails): Promise<boolean> {
  if (!emailConfigured()) {
    console.log('Email skipped (Resend not configured):', details.attendeeEmail)
    return false
  }

  const timeUntilMeeting = Math.round((details.startTime.getTime() - Date.now()) / (1000 * 60 * 60))
  const reminderText = timeUntilMeeting <= 1 ? 'starting soon' : `in ${timeUntilMeeting} hours`

  try {
    const { error } = await deliverEmail({
      from: senderFor(details.businessName),
      to: details.attendeeEmail,
      subject: `Reminder: ${details.eventName} with ${details.hostName} ${reminderText}`,
      html: `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Meeting Reminder</title>
          </head>
          <body style="margin: 0; padding: 0; background-color: #0f0f0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
            <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
              <tr>
                <td>
                  <!-- Logo -->
                  <div style="text-align: center; margin-bottom: 32px;">
                    <h1 style="margin: 0; font-size: 24px; font-weight: 700; color: #ffffff;">${escapeHtml(details.hostName)}</h1>
                  </div>
                  
                  <!-- Reminder Badge -->
                  <div style="text-align: center; margin-bottom: 24px;">
                    <div style="display: inline-block; padding: 8px 16px; background: linear-gradient(135deg, rgba(251, 191, 36, 0.2), rgba(251, 191, 36, 0.1)); border: 1px solid rgba(251, 191, 36, 0.3); border-radius: 9999px;">
                      <span style="color: #fbbf24; font-size: 14px; font-weight: 600;">⏰ Meeting Reminder</span>
                    </div>
                  </div>
                  
                  <!-- Main Content -->
                  <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.02)); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; padding: 32px;">
                    <h2 style="margin: 0 0 8px 0; font-size: 20px; color: #ffffff; text-align: center;">
                      ${escapeHtml(details.eventName)}
                    </h2>
                    <p style="margin: 0 0 24px 0; color: #fbbf24; font-size: 16px; text-align: center; font-weight: 600;">
                      Starting ${reminderText}!
                    </p>
                    
                    <div style="background: rgba(255, 255, 255, 0.05); border-radius: 12px; padding: 20px; margin-bottom: 24px;">
                      <table width="100%" cellpadding="0" cellspacing="0">
                        <tr>
                          <td style="padding: 8px 0;">
                            <span style="color: #9ca3af; font-size: 14px;">📅 When</span>
                          </td>
                          <td style="padding: 8px 0; text-align: right;">
                            <span style="color: #ffffff; font-size: 14px;">${formatDateTime(details.startTime, details.timezone)}</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="padding: 8px 0;">
                            <span style="color: #9ca3af; font-size: 14px;">⏱ Duration</span>
                          </td>
                          <td style="padding: 8px 0; text-align: right;">
                            <span style="color: #ffffff; font-size: 14px;">${details.duration} minutes</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="padding: 8px 0;">
                            <span style="color: #9ca3af; font-size: 14px;">👤 With</span>
                          </td>
                          <td style="padding: 8px 0; text-align: right;">
                            <span style="color: #ffffff; font-size: 14px;">${escapeHtml(details.hostName)}</span>
                          </td>
                        </tr>
                      </table>
                    </div>
                    
                    ${details.meetLink ? `
                    <!-- Join Meeting Button -->
                    <div style="text-align: center;">
                      <a href="${escapeHtml(details.meetLink)}" style="display: inline-block; padding: 14px 32px; background: linear-gradient(135deg, #8b5cf6, #7c3aed); color: #ffffff; text-decoration: none; font-weight: 600; font-size: 16px; border-radius: 12px;">
                        Join Google Meet →
                      </a>
                    </div>
                    ` : ''}
                  </div>
                  
                  <!-- Footer -->
                  <div style="text-align: center; margin-top: 32px;">
                    <p style="color: #4b5563; font-size: 11px; margin: 0;">
                      Powered by <a href="https://meetwith.dev" style="color: #8b5cf6; text-decoration: none;">MeetWith</a>
                    </p>
                  </div>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    })

    if (error) {
      console.error('Error sending reminder email:', error)
      return false
    }

    return true
  } catch (error) {
    console.error('Error sending reminder email:', error)
    return false
  }
}

// ============================================
// RESCHEDULE EMAILS
// ============================================

interface RescheduleDetails {
  businessName?: string | null
  hostName: string
  hostEmail: string
  attendeeName: string
  attendeeEmail: string
  eventName: string
  oldStartTime: Date
  oldEndTime: Date
  newStartTime: Date
  newEndTime: Date
  timezone: string
  meetLink?: string
  bookingId: string
}

/**
 * Send reschedule notification to attendee
 */
export async function sendRescheduleToAttendee(details: RescheduleDetails): Promise<boolean> {
  if (!emailConfigured()) {
    console.log('Email skipped (Resend not configured):', details.attendeeEmail)
    return false
  }

  try {
    const { error } = await deliverEmail({
      from: senderFor(details.businessName),
      to: details.attendeeEmail,
      subject: `Rescheduled: ${details.eventName} with ${details.hostName}`,
      html: `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Meeting Rescheduled</title>
          </head>
          <body style="margin: 0; padding: 0; background-color: #0f0f0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
            <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
              <tr>
                <td>
                  <!-- Logo -->
                  <div style="text-align: center; margin-bottom: 32px;">
                    <h1 style="margin: 0; font-size: 24px; font-weight: 700; color: #ffffff;">${escapeHtml(details.hostName)}</h1>
                  </div>
                  
                  <!-- Reschedule Badge -->
                  <div style="text-align: center; margin-bottom: 24px;">
                    <div style="display: inline-block; padding: 8px 16px; background: linear-gradient(135deg, rgba(59, 130, 246, 0.2), rgba(59, 130, 246, 0.1)); border: 1px solid rgba(59, 130, 246, 0.3); border-radius: 9999px;">
                      <span style="color: #3b82f6; font-size: 14px; font-weight: 600;">📅 Meeting Rescheduled</span>
                    </div>
                  </div>
                  
                  <!-- Main Content -->
                  <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.02)); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; padding: 32px;">
                    <h2 style="margin: 0 0 24px 0; font-size: 20px; color: #ffffff; text-align: center;">
                      ${escapeHtml(details.eventName)}
                    </h2>
                    
                    <!-- Old Time (crossed out) -->
                    <div style="background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.2); border-radius: 12px; padding: 16px; margin-bottom: 16px;">
                      <p style="margin: 0; color: #9ca3af; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px;">Previous Time</p>
                      <p style="margin: 8px 0 0 0; color: #ef4444; font-size: 14px; text-decoration: line-through;">
                        ${formatDateTime(details.oldStartTime, details.timezone)}
                      </p>
                    </div>
                    
                    <!-- New Time -->
                    <div style="background: rgba(34, 197, 94, 0.1); border: 1px solid rgba(34, 197, 94, 0.2); border-radius: 12px; padding: 16px; margin-bottom: 24px;">
                      <p style="margin: 0; color: #9ca3af; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px;">New Time</p>
                      <p style="margin: 8px 0 0 0; color: #22c55e; font-size: 16px; font-weight: 600;">
                        ${formatDateTime(details.newStartTime, details.timezone)}
                      </p>
                    </div>
                    
                    <!-- Meeting Details -->
                    <div style="background: rgba(255, 255, 255, 0.05); border-radius: 12px; padding: 20px; margin-bottom: 24px;">
                      <table width="100%" cellpadding="0" cellspacing="0">
                        <tr>
                          <td style="padding: 8px 0;">
                            <span style="color: #9ca3af; font-size: 14px;">👤 With</span>
                          </td>
                          <td style="padding: 8px 0; text-align: right;">
                            <span style="color: #ffffff; font-size: 14px; font-weight: 500;">${escapeHtml(details.hostName)}</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="padding: 8px 0;">
                            <span style="color: #9ca3af; font-size: 14px;">⏱️ Duration</span>
                          </td>
                          <td style="padding: 8px 0; text-align: right;">
                            <span style="color: #ffffff; font-size: 14px;">${Math.round((details.newEndTime.getTime() - details.newStartTime.getTime()) / 60000)} minutes</span>
                          </td>
                        </tr>
                      </table>
                    </div>
                    
                    ${details.meetLink ? `
                    <!-- Join Meeting Button -->
                    <div style="text-align: center;">
                      <a href="${escapeHtml(details.meetLink)}" style="display: inline-block; padding: 14px 32px; background: linear-gradient(135deg, #8b5cf6, #7c3aed); color: #ffffff; text-decoration: none; font-weight: 600; font-size: 16px; border-radius: 12px;">
                        Join Google Meet →
                      </a>
                    </div>
                    ` : ''}
                  </div>
                  
                  <!-- Footer -->
                  <div style="text-align: center; margin-top: 32px;">
                    <p style="color: #6b7280; font-size: 12px; margin: 0;">
                      Your calendar has been updated automatically.
                    </p>
                    <p style="color: #4b5563; font-size: 11px; margin-top: 16px;">
                      Powered by <a href="https://meetwith.dev" style="color: #8b5cf6; text-decoration: none;">MeetWith</a>
                    </p>
                  </div>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    })

    if (error) {
      console.error('Error sending reschedule email to attendee:', error)
      return false
    }

    return true
  } catch (error) {
    console.error('Error sending reschedule email to attendee:', error)
    return false
  }
}

/**
 * Send reschedule notification to host
 */
export async function sendRescheduleToHost(details: RescheduleDetails): Promise<boolean> {
  if (!emailConfigured()) {
    console.log('Email skipped (Resend not configured):', details.hostEmail)
    return false
  }

  try {
    const { error } = await deliverEmail({
      from: senderFor(details.businessName),
      to: details.hostEmail,
      subject: `Meeting Rescheduled: ${details.eventName} with ${details.attendeeName}`,
      html: `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>Meeting Rescheduled</title>
          </head>
          <body style="margin: 0; padding: 0; background-color: #0f0f0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
            <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
              <tr>
                <td>
                  <!-- Logo -->
                  <div style="text-align: center; margin-bottom: 32px;">
                    <h1 style="margin: 0; font-size: 24px; font-weight: 700; color: #ffffff;">
                      <span style="color: #8b5cf6;">Meet</span>With
                    </h1>
                  </div>
                  
                  <!-- Reschedule Badge -->
                  <div style="text-align: center; margin-bottom: 24px;">
                    <div style="display: inline-block; padding: 8px 16px; background: linear-gradient(135deg, rgba(59, 130, 246, 0.2), rgba(59, 130, 246, 0.1)); border: 1px solid rgba(59, 130, 246, 0.3); border-radius: 9999px;">
                      <span style="color: #3b82f6; font-size: 14px; font-weight: 600;">📅 Meeting Rescheduled by Guest</span>
                    </div>
                  </div>
                  
                  <!-- Main Content -->
                  <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.02)); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; padding: 32px;">
                    <h2 style="margin: 0 0 8px 0; font-size: 20px; color: #ffffff; text-align: center;">
                      ${escapeHtml(details.eventName)}
                    </h2>
                    <p style="margin: 0 0 24px 0; color: #9ca3af; font-size: 14px; text-align: center;">
                      ${escapeHtml(details.attendeeName)} has rescheduled this meeting
                    </p>
                    
                    <!-- Old Time (crossed out) -->
                    <div style="background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.2); border-radius: 12px; padding: 16px; margin-bottom: 16px;">
                      <p style="margin: 0; color: #9ca3af; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px;">Previous Time</p>
                      <p style="margin: 8px 0 0 0; color: #ef4444; font-size: 14px; text-decoration: line-through;">
                        ${formatDateTime(details.oldStartTime, details.timezone)}
                      </p>
                    </div>
                    
                    <!-- New Time -->
                    <div style="background: rgba(34, 197, 94, 0.1); border: 1px solid rgba(34, 197, 94, 0.2); border-radius: 12px; padding: 16px; margin-bottom: 24px;">
                      <p style="margin: 0; color: #9ca3af; font-size: 12px; text-transform: uppercase; letter-spacing: 0.5px;">New Time</p>
                      <p style="margin: 8px 0 0 0; color: #22c55e; font-size: 16px; font-weight: 600;">
                        ${formatDateTime(details.newStartTime, details.timezone)}
                      </p>
                    </div>
                    
                    <!-- Attendee Details -->
                    <div style="background: rgba(255, 255, 255, 0.05); border-radius: 12px; padding: 20px;">
                      <table width="100%" cellpadding="0" cellspacing="0">
                        <tr>
                          <td style="padding: 8px 0;">
                            <span style="color: #9ca3af; font-size: 14px;">👤 Guest</span>
                          </td>
                          <td style="padding: 8px 0; text-align: right;">
                            <span style="color: #ffffff; font-size: 14px; font-weight: 500;">${escapeHtml(details.attendeeName)}</span>
                          </td>
                        </tr>
                        <tr>
                          <td style="padding: 8px 0;">
                            <span style="color: #9ca3af; font-size: 14px;">✉️ Email</span>
                          </td>
                          <td style="padding: 8px 0; text-align: right;">
                            <a href="mailto:${escapeHtml(details.attendeeEmail)}" style="color: #8b5cf6; font-size: 14px; text-decoration: none;">${escapeHtml(details.attendeeEmail)}</a>
                          </td>
                        </tr>
                      </table>
                    </div>
                  </div>
                  
                  <!-- Footer -->
                  <div style="text-align: center; margin-top: 32px;">
                    <p style="color: #6b7280; font-size: 12px; margin: 0;">
                      Your calendar has been updated automatically.
                    </p>
                    <p style="color: #4b5563; font-size: 11px; margin-top: 16px;">
                      <a href="https://meetwith.dev/dashboard" style="color: #8b5cf6; text-decoration: none;">View in Dashboard</a>
                    </p>
                  </div>
                </td>
              </tr>
            </table>
          </body>
        </html>
      `,
    })

    if (error) {
      console.error('Error sending reschedule email to host:', error)
      return false
    }

    return true
  } catch (error) {
    console.error('Error sending reschedule email to host:', error)
    return false
  }
}

/**
 * Send reschedule notification emails to both parties
 */
export async function sendRescheduleEmails(details: RescheduleDetails): Promise<{
  attendeeEmail: boolean
  hostEmail: boolean
}> {
  const [attendeeResult, hostResult] = await Promise.all([
    sendRescheduleToAttendee(details),
    sendRescheduleToHost(details),
  ])

  return {
    attendeeEmail: attendeeResult,
    hostEmail: hostResult,
  }
}
