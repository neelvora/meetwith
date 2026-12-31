import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

vi.mock('@/components/TurnstileWidget', () => ({ TurnstileWidget: () => null }))
vi.mock('@/lib/email/transport', () => ({ deliverEmail: vi.fn(), emailConfigured: () => true }))

import { describeLocation, describePublicLocation } from '@/lib/location'
import TimeSlotPicker from '@/app/[username]/TimeSlotPicker'
import BookingForm from '@/app/[username]/BookingForm'
import BookingConfirmation from '@/app/[username]/BookingConfirmation'
import EventTypeCard from '@/app/[username]/EventTypeCard'
import { attendeeConfirmationEmail } from '@/lib/email'

describe('describeLocation', () => {
  it('names each kind of location', () => {
    expect(describeLocation('google_meet', '')).toBe('Google Meet')
    expect(describeLocation('zoom', 'https://zoom.us/j/1')).toBe('Zoom')
    expect(describeLocation('phone', '')).toBe('Phone call')
    expect(describeLocation('phone', '512-555-0100')).toBe('Phone call (512-555-0100)')
    expect(describeLocation('in_person', '')).toBe('In person')
    expect(describeLocation('in_person', '100 Main St')).toBe('In person (100 Main St)')
    expect(describeLocation('custom', 'Our office')).toBe('Our office')
    expect(describeLocation('custom', '  ')).toBe('Location shared after booking')
  })

  it('treats a missing or unknown type as Google Meet', () => {
    expect(describeLocation(undefined)).toBe('Google Meet')
    expect(describeLocation(null, null)).toBe('Google Meet')
    expect(describeLocation('', '')).toBe('Google Meet')
    expect(describeLocation('carrier_pigeon', 'roof')).toBe('Google Meet')
  })

  it('names only the kind of place on the pages shown before booking', () => {
    expect(describePublicLocation('phone')).toBe('Phone call')
    expect(describePublicLocation('zoom')).toBe('Zoom')
    expect(describePublicLocation('in_person')).toBe('In person')
    expect(describePublicLocation('custom')).toBe('Location shared after booking')
    expect(describePublicLocation(undefined)).toBe('Google Meet')
  })
})

const phoneService = {
  id: 'evt-phone',
  slug: 'phone-check',
  name: 'Phone check',
  description: '',
  color: 'violet',
  duration: 30,
  locationType: 'phone',
}
const slot = { date: '2030-01-07', start: '2030-01-07T15:00:00.000Z', end: '2030-01-07T15:30:00.000Z' }

describe('a phone call service in the booking flow', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({ json: async () => ({ slots: {} }) }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('says Phone call on the service card', () => {
    render(<EventTypeCard eventType={phoneService} onSelect={() => {}} />)
    expect(screen.getByText('Phone call')).toBeInTheDocument()
    expect(screen.queryByText(/Google Meet/)).toBeNull()
    expect(screen.queryByText(/512-555-0100/)).toBeNull()
  })

  it('says Phone call on the time picker', async () => {
    const { container } = render(
      <TimeSlotPicker username="host" eventType={phoneService} onBack={() => {}} onBook={() => {}} />
    )
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    const subtitle = screen.getByRole('heading', { name: 'Phone check' }).nextElementSibling
    expect(subtitle?.textContent).toContain('Phone call')
    expect(container.textContent).not.toContain('Google Meet')
    expect(container.textContent).not.toContain('512-555-0100')
  })

  it('says Phone call on the details form', () => {
    render(
      <BookingForm username="host" eventType={phoneService} selectedSlot={slot} hostName="Host" onBack={() => {}} onSuccess={() => {}} />
    )
    expect(screen.getByText('Phone call')).toBeInTheDocument()
    expect(screen.queryByText(/Google Meet/)).toBeNull()
  })

  it('keeps the link note for a Google Meet service on the details form', () => {
    render(
      <BookingForm
        username="host"
        eventType={{ ...phoneService, locationType: 'google_meet' }}
        selectedSlot={slot}
        hostName="Host"
        onBack={() => {}}
        onSuccess={() => {}}
      />
    )
    expect(screen.getByText('Google Meet (link will be provided)')).toBeInTheDocument()
  })

  it('gives the number on the confirmation from the booking the server returned', () => {
    render(
      <BookingConfirmation
        booking={{ id: 'bk-1', location: 'Phone call (512-555-0100)' }}
        eventType={phoneService}
        selectedSlot={slot}
        attendeeName="Visitor"
        attendeeEmail="visitor@example.com"
        hostName="Host"
        calendarInvite={true}
      />
    )
    expect(screen.getByText('Phone call (512-555-0100)')).toBeInTheDocument()
    expect(screen.queryByText(/Google Meet \(link in calendar invite\)/)).toBeNull()
  })

  it('names only the kind of place on the confirmation when the server sent no location', () => {
    render(
      <BookingConfirmation
        booking={{ id: 'bk-1' }}
        eventType={phoneService}
        selectedSlot={slot}
        attendeeName="Visitor"
        attendeeEmail="visitor@example.com"
        hostName="Host"
        calendarInvite={true}
      />
    )
    expect(screen.getByText('Phone call')).toBeInTheDocument()
  })

  it('offers no Meet on the confirmation even when the booking carries a Meet link', () => {
    render(
      <BookingConfirmation
        booking={{ id: 'bk-1', meetLink: 'https://meet.google.com/abc-defg-hij', location: 'Phone call (512-555-0100)' }}
        eventType={phoneService}
        selectedSlot={slot}
        attendeeName="Visitor"
        attendeeEmail="visitor@example.com"
        hostName="Host"
        calendarInvite={true}
      />
    )
    expect(screen.getByText('Phone call (512-555-0100)')).toBeInTheDocument()
    expect(screen.queryByText(/Google Meet/)).toBeNull()
    expect(document.querySelector('a[href^="https://meet.google.com"]')).toBeNull()
  })

  it('keeps the join button for a Google Meet service with a link', () => {
    render(
      <BookingConfirmation
        booking={{ id: 'bk-1', meetLink: 'https://meet.google.com/abc-defg-hij' }}
        eventType={{ ...phoneService, locationType: undefined }}
        selectedSlot={slot}
        attendeeName="Visitor"
        attendeeEmail="visitor@example.com"
        hostName="Host"
        calendarInvite={true}
      />
    )
    expect(screen.getAllByText('Join Google Meet')).toHaveLength(2)
  })
})

describe('the visitor confirmation email', () => {
  const details = {
    hostName: 'Example Studio',
    hostEmail: 'owner@example.com',
    attendeeName: 'Visitor',
    attendeeEmail: 'visitor@example.com',
    eventName: 'Phone check',
    startTime: new Date('2030-03-04T15:00:00.000Z'),
    endTime: new Date('2030-03-04T15:30:00.000Z'),
    duration: 30,
    timezone: 'America/Chicago',
    bookingId: 'bk-1',
  }

  it('names the location and leaves out the Meet button without a link', () => {
    const html = attendeeConfirmationEmail({ ...details, location: 'Phone call (512-555-0100)' })
    expect(html).toContain('Location: Phone call (512-555-0100).')
    expect(html).not.toContain('Join Google Meet')
  })

  it('keeps the Meet button when there is a link', () => {
    const html = attendeeConfirmationEmail({ ...details, location: 'Google Meet', meetLink: 'https://meet.google.com/abc' })
    expect(html).toContain('Location: Google Meet.')
    expect(html).toContain('Join Google Meet')
  })
})
