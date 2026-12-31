import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { deliverEmail, emailConfigured, createCalendarEvent } = vi.hoisted(() => ({
  deliverEmail: vi.fn(),
  emailConfigured: vi.fn(),
  createCalendarEvent: vi.fn(),
}))

vi.mock('@/lib/email/transport', () => ({ deliverEmail, emailConfigured }))
vi.mock('@/lib/calendar/googleClient', () => ({ createCalendarEvent }))
vi.mock('@/lib/analytics', () => ({ trackBookingEvent: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/ai/followUp', () => ({ generateAndStoreFollowUp: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/webhooks', () => ({
  sendWebhook: vi.fn().mockResolvedValue(undefined),
  buildBookingCreatedPayload: vi.fn().mockReturnValue({}),
}))
vi.mock('@/lib/crypto', () => ({ decryptToken: (value: string) => value }))

import { finalizeBooking } from '@/lib/booking/confirm'

const HOST = { id: 'host', email: 'owner@example.com', name: 'Test Owner', timezone: 'America/Chicago' }
const SERVICE = { id: 'svc-1', user_id: 'host', name: 'Site build', deliverable: 'A one page site', delivery_time: 'Two weeks' }

function bookingRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'bk-1',
    user_id: 'host',
    event_type_id: SERVICE.id,
    start_time: '2030-03-04T16:00:00.000Z',
    end_time: '2030-03-04T16:30:00.000Z',
    duration_minutes: 30,
    attendee_name: 'Pat Visitor',
    attendee_email: 'pat@example.com',
    attendee_timezone: 'America/New_York',
    notes: null,
    status: 'confirmed',
    payment_status: null,
    intake_answers: [{ question: 'What do you need?', answer: 'A new site' }],
    ...overrides,
  }
}

function run(db: FakeSupabase, booking = bookingRow()) {
  db.rows('bookings').push(booking)
  return finalizeBooking(db.asClient(), {
    host: HOST,
    booking,
    eventTypeId: SERVICE.id,
    eventTypeName: SERVICE.name,
  })
}

function mailTo(address: string) {
  const calls = deliverEmail.mock.calls.filter(([m]) => m.to === address)
  expect(calls).toHaveLength(1)
  return calls[0][0] as { from: string; to: string; subject: string; html: string; replyTo?: string }
}

describe('finalizeBooking emails', () => {
  let db: FakeSupabase

  beforeEach(() => {
    deliverEmail.mockReset()
    deliverEmail.mockResolvedValue({ error: null })
    emailConfigured.mockReset()
    emailConfigured.mockReturnValue(true)
    createCalendarEvent.mockReset()
    delete process.env.EMAIL_FROM
    db = new FakeSupabase({ users: [{ ...HOST, business_name: null }], event_types: [SERVICE] })
  })

  it('sends a free booking exactly two emails, one to the visitor and one to the owner', async () => {
    await run(db)

    expect(deliverEmail).toHaveBeenCalledTimes(2)
    const visitor = mailTo('pat@example.com')
    const owner = mailTo('owner@example.com')

    expect(visitor.from).toBe('MeetWith <bookings@meetwith.dev>')
    expect(visitor.replyTo).toBe('owner@example.com')
    expect(visitor.subject).toBe('Confirmed: Site build on Monday, March 4')
    expect(visitor.html).toContain('Hi Pat Visitor,')
    expect(visitor.html).toContain('You are booked. Site build on Monday, March 4, 2030 at 11:00 AM (EST).')
    expect(visitor.html).toContain('We will send the meeting details to this address before the time.')
    expect(visitor.html).not.toContain('calendar invitation')
    expect(visitor.html).toContain('What you get: A one page site. Delivery: Two weeks.')
    expect(visitor.html).toContain('Need to change the time? Reply to this email.')
    expect(visitor.html).toContain('>Test Owner</p>')
    expect(visitor.html).not.toContain('Paid:')

    expect(owner.subject).toBe('New booking: Site build with Pat Visitor')
    expect(owner.html).toContain('What they told us')
    expect(owner.html).toContain('A new site')
    expect(owner.html).not.toContain('Paid')
  })

  it('adds the paid amount and the calendar line for a paid booking with a calendar event', async () => {
    db.rows('calendar_accounts').push({
      id: 'cal-1',
      user_id: 'host',
      provider: 'google',
      access_token: 'token',
      calendar_id: 'primary',
      write_to_calendar: true,
    })
    db.rows('payments').push({ id: 'pay-1', booking_id: 'bk-1', amount_cents: 25000, currency: 'usd', status: 'succeeded' })
    createCalendarEvent.mockResolvedValue({ id: 'evt-1' })

    const result = await run(db, bookingRow({ payment_status: 'succeeded' }))
    expect(result.calendarEventId).toBe('evt-1')

    expect(deliverEmail).toHaveBeenCalledTimes(2)
    const visitor = mailTo('pat@example.com')
    expect(visitor.html).toContain('Paid: $250.00.')
    expect(visitor.html).toContain('A calendar invitation is on its way to this address.')
    expect(visitor.html).not.toContain('We will send the meeting details')

    const owner = mailTo('owner@example.com')
    expect(owner.html).toContain('$250.00')
  })

  it('leaves the paid line off when the booking payment has not succeeded', async () => {
    db.rows('payments').push({ id: 'pay-1', booking_id: 'bk-1', amount_cents: 25000, currency: 'usd', status: 'pending' })
    await run(db, bookingRow({ payment_status: 'pending' }))
    expect(mailTo('pat@example.com').html).not.toContain('Paid:')
  })

  it('signs and sends as the business when one is set', async () => {
    db.rows('users')[0].business_name = 'Example Studio'
    await run(db)

    const visitor = mailTo('pat@example.com')
    expect(visitor.from).toBe('Example Studio <bookings@meetwith.dev>')
    expect(visitor.html).toContain('>Example Studio</p>')
    expect(visitor.html).not.toContain('Test Owner')
    expect(mailTo('owner@example.com').from).toBe('Example Studio <bookings@meetwith.dev>')
  })
})

describe('finalizeBooking and the meeting place', () => {
  let db: FakeSupabase

  const MEET_EVENT = {
    id: 'evt-1',
    conferenceData: { entryPoints: [{ entryPointType: 'video', uri: 'https://meet.google.com/abc-defg-hij' }] },
  }

  beforeEach(() => {
    deliverEmail.mockReset()
    deliverEmail.mockResolvedValue({ error: null })
    emailConfigured.mockReset()
    emailConfigured.mockReturnValue(true)
    createCalendarEvent.mockReset()
    createCalendarEvent.mockResolvedValue(MEET_EVENT)
    db = new FakeSupabase({
      users: [{ ...HOST, business_name: null }],
      event_types: [SERVICE],
      calendar_accounts: [
        { id: 'cal-1', user_id: 'host', provider: 'google', access_token: 'token', calendar_id: 'primary', write_to_calendar: true },
      ],
    })
  })

  it('asks Google for a Meet and sends the join button for a Google Meet service', async () => {
    const result = await run(db)

    expect(createCalendarEvent.mock.calls[0][2].conferenceDataVersion).toBe(1)
    expect(result.meetLink).toBe('https://meet.google.com/abc-defg-hij')
    expect(db.rows('bookings')[0].location).toBe('https://meet.google.com/abc-defg-hij')
    expect(mailTo('pat@example.com').html).toContain('Join Google Meet')
    expect(mailTo('owner@example.com').html).toContain('Join Google Meet')
  })

  it('creates no Meet for a phone service and never offers one, even if Google sends one back', async () => {
    db.rows('event_types')[0].location_type = 'phone'
    db.rows('event_types')[0].location_value = '+1 210 555 0100'

    const result = await run(db)

    expect(createCalendarEvent).toHaveBeenCalledTimes(1)
    expect(createCalendarEvent.mock.calls[0][2]).not.toHaveProperty('conferenceDataVersion')
    expect(result.calendarEventId).toBe('evt-1')
    expect(result.meetLink).toBeUndefined()
    expect(db.rows('bookings')[0].location).toBeNull()

    const visitor = mailTo('pat@example.com')
    expect(visitor.html).toContain('Location: Phone call (+1 210 555 0100).')
    expect(result.location).toBe('Phone call (+1 210 555 0100)')
    expect(visitor.html).not.toContain('Google Meet')
    expect(visitor.html).not.toContain('meet.google.com')
    const owner = mailTo('owner@example.com')
    expect(owner.html).not.toContain('Google Meet')
    expect(owner.html).not.toContain('meet.google.com')
  })

  it('creates no Meet for an in person service', async () => {
    db.rows('event_types')[0].location_type = 'in_person'
    db.rows('event_types')[0].location_value = '100 Main St'

    const result = await run(db)

    expect(createCalendarEvent.mock.calls[0][2]).not.toHaveProperty('conferenceDataVersion')
    expect(result.meetLink).toBeUndefined()
    expect(mailTo('pat@example.com').html).not.toContain('Join Google Meet')
  })
})
