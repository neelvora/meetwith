import { describe, it, expect, vi, beforeEach } from 'vitest'

const { deliverEmail, emailConfigured } = vi.hoisted(() => ({
  deliverEmail: vi.fn(),
  emailConfigured: vi.fn(),
}))

vi.mock('@/lib/email/transport', () => ({ deliverEmail, emailConfigured }))

import {
  sendAttendeeConfirmation,
  sendHostNotification,
  sendCancellationToAttendee,
  sendCancellationToHost,
  sendReminderEmail,
  sendRescheduleToAttendee,
  sendRescheduleToHost,
} from '@/lib/email'
import { senderFor } from '@/lib/branding'

const RAW = '<b>Eve</b>'
const ESCAPED = '&lt;b&gt;Eve&lt;/b&gt;'

const start = new Date('2030-03-04T15:00:00.000Z')
const end = new Date('2030-03-04T15:30:00.000Z')

const booking = {
  hostName: 'Example Studio',
  hostEmail: 'owner@example.com',
  attendeeName: RAW,
  attendeeEmail: 'eve@example.com',
  eventName: `Intro ${RAW}`,
  startTime: start,
  endTime: end,
  duration: 30,
  timezone: 'America/Chicago',
  notes: `Notes ${RAW}`,
  bookingId: 'booking-1',
}

const cancellation = {
  hostName: 'Example Studio',
  hostEmail: 'owner@example.com',
  attendeeName: RAW,
  attendeeEmail: 'eve@example.com',
  eventName: `Intro ${RAW}`,
  startTime: start,
  endTime: end,
  timezone: 'America/Chicago',
  cancelledBy: 'attendee' as const,
  reason: `Reason ${RAW}`,
}

const reschedule = {
  hostName: 'Example Studio',
  hostEmail: 'owner@example.com',
  attendeeName: RAW,
  attendeeEmail: 'eve@example.com',
  eventName: `Intro ${RAW}`,
  oldStartTime: start,
  oldEndTime: end,
  newStartTime: new Date('2030-03-05T15:00:00.000Z'),
  newEndTime: new Date('2030-03-05T15:30:00.000Z'),
  timezone: 'America/Chicago',
  bookingId: 'booking-1',
}

function lastHtml(): string {
  return deliverEmail.mock.calls.at(-1)![0].html as string
}

describe('booking email templates', () => {
  beforeEach(() => {
    deliverEmail.mockReset()
    deliverEmail.mockResolvedValue({ error: null })
    emailConfigured.mockReset()
    emailConfigured.mockReturnValue(true)
  })

  it.each([
    ['attendee confirmation', () => sendAttendeeConfirmation(booking)],
    ['host notification', () => sendHostNotification(booking)],
    ['cancellation to attendee', () => sendCancellationToAttendee(cancellation)],
    ['cancellation to host', () => sendCancellationToHost(cancellation)],
    ['reminder', () => sendReminderEmail({ ...booking, meetLink: undefined })],
    ['reschedule to attendee', () => sendRescheduleToAttendee(reschedule)],
    ['reschedule to host', () => sendRescheduleToHost(reschedule)],
  ])('escapes what a visitor typed in the %s', async (_name, send) => {
    expect(await send()).toBe(true)
    const html = lastHtml()
    expect(html).not.toContain(RAW)
    expect(html).toContain(ESCAPED)
  })

  it.each([
    ['attendee confirmation', (b: string | null) => sendAttendeeConfirmation({ ...booking, businessName: b })],
    ['host notification', (b: string | null) => sendHostNotification({ ...booking, businessName: b })],
    ['cancellation to attendee', (b: string | null) => sendCancellationToAttendee({ ...cancellation, businessName: b })],
    ['cancellation to host', (b: string | null) => sendCancellationToHost({ ...cancellation, businessName: b })],
    ['reminder', (b: string | null) => sendReminderEmail({ ...booking, businessName: b })],
    ['reschedule to attendee', (b: string | null) => sendRescheduleToAttendee({ ...reschedule, businessName: b })],
    ['reschedule to host', (b: string | null) => sendRescheduleToHost({ ...reschedule, businessName: b })],
  ])('takes the %s sender from senderFor', async (_name, send) => {
    await send(null)
    expect(deliverEmail.mock.calls.at(-1)![0].from).toBe(senderFor(null))
    await send('Example Studio')
    expect(deliverEmail.mock.calls.at(-1)![0].from).toBe(senderFor('Example Studio'))
    expect(senderFor('Example Studio')).toContain('Example Studio <')
  })

  it.each([
    ['attendee confirmation', () => sendAttendeeConfirmation(booking)],
    ['cancellation to attendee', () => sendCancellationToAttendee(cancellation)],
    ['reminder', () => sendReminderEmail(booking)],
    ['reschedule to attendee', () => sendRescheduleToAttendee(reschedule)],
  ])('heads the %s with the business name instead of the MeetWith wordmark', async (_name, send) => {
    await send()
    const html = lastHtml()
    expect(html).toContain('>Example Studio</h1>')
    expect(html).not.toContain('Meet</span>With')
  })

  it.each([
    ['host notification', () => sendHostNotification(booking)],
    ['cancellation to host', () => sendCancellationToHost(cancellation)],
    ['reschedule to host', () => sendRescheduleToHost(reschedule)],
  ])('keeps the MeetWith wordmark on the %s', async (_name, send) => {
    await send()
    expect(lastHtml()).toContain('Meet</span>With')
  })

  it('escapes the business name in the header', async () => {
    await sendReminderEmail({ ...booking, hostName: RAW })
    const html = lastHtml()
    expect(html).toContain(`>${ESCAPED}</h1>`)
    expect(html).not.toContain(RAW)
  })

  it('writes the attendee confirmation as the business, with the paid and calendar lines only when they apply', async () => {
    await sendAttendeeConfirmation({ ...booking, businessName: 'Example Studio' })
    let html = lastHtml()
    expect(html).toContain('Example Studio')
    expect(html).toContain(`Hi ${ESCAPED},`)
    expect(html).not.toContain(RAW)
    expect(html).not.toContain('Paid:')
    expect(html).not.toContain('calendar invitation')
    expect(html).toContain('We will send the meeting details to this address before the time.')

    await sendAttendeeConfirmation({ ...booking, paidCents: 25000, currency: 'usd', calendarInvite: true })
    html = lastHtml()
    expect(html).toContain('Paid: $250.00.')
    expect(html).toContain('A calendar invitation is on its way to this address.')
    expect(html).not.toContain('We will send the meeting details')
  })

  it('adds what the buyer gets and the delivery time when the service has them', async () => {
    await sendAttendeeConfirmation({ ...booking, deliverable: 'A one page site', deliveryTime: 'Two weeks' })
    expect(lastHtml()).toContain('What you get: A one page site. Delivery: Two weeks.')
    await sendAttendeeConfirmation({ ...booking, deliverable: 'A one page site' })
    expect(lastHtml()).toContain('What you get: A one page site.</p>')
    await sendAttendeeConfirmation(booking)
    expect(lastHtml()).not.toContain('What you get')
  })

  it('escapes a meet link inside an href', async () => {
    await sendAttendeeConfirmation({ ...booking, meetLink: 'https://meet.example.com/a"onmouseover="x' })
    const html = lastHtml()
    expect(html).not.toContain('a"onmouseover')
    expect(html).toContain('a&quot;onmouseover=&quot;x')
  })
})

describe('inquiry acknowledgement', () => {
  it('says how and when the visitor hears back, what they asked about, and who it is from', async () => {
    const { inquiryAcknowledgementEmail, INQUIRY_ACKNOWLEDGEMENT_SUBJECT } = await import('@/lib/email/inquiry')
    const html = inquiryAcknowledgementEmail({
      name: RAW,
      contactPreference: 'phone',
      email: 'eve@example.com',
      phone: '555 123 4567',
      serviceName: 'Intro call',
      intakeAnswers: [{ question: 'What do you need?', answer: `A site ${RAW}` }],
      businessName: 'Example Studio',
    })
    expect(INQUIRY_ACKNOWLEDGEMENT_SUBJECT).toBe('We got your message')
    expect(html).toContain(`Hi ${ESCAPED},`)
    expect(html).not.toContain(RAW)
    expect(html).toContain('We will reach out by phone at 555 123 4567 within one business day.')
    expect(html).toContain('You asked about: Intro call.')
    expect(html).toContain('What you told us')
    expect(html).toContain('What do you need?')
    expect(html).toContain(`A site ${ESCAPED}`)
    expect(html).toContain('reply to this email')
    expect(html).toContain('Example Studio')
  })
})
