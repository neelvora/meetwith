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

  it('escapes a meet link inside an href', async () => {
    await sendAttendeeConfirmation({ ...booking, meetLink: 'https://meet.example.com/a"onmouseover="x' })
    const html = lastHtml()
    expect(html).not.toContain('a"onmouseover')
    expect(html).toContain('a&quot;onmouseover=&quot;x')
  })
})
