import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useEffect } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('@/components/TurnstileWidget', () => ({
  TurnstileWidget: ({ onVerify }: { onVerify: (token: string) => void }) => {
    useEffect(() => onVerify('test-token'), [onVerify])
    return null
  },
}))

import BookingConfirmation from '@/app/[username]/BookingConfirmation'
import BookingForm from '@/app/[username]/BookingForm'

const eventType = { name: 'Intro call', duration: 30 }
const selectedSlot = { start: '2030-01-07T15:00:00.000Z', end: '2030-01-07T15:30:00.000Z', timezone: 'America/Chicago' }

function show(calendarInvite: boolean, meetLink?: string) {
  return render(
    <BookingConfirmation
      booking={{ id: 'b-1', meetLink }}
      eventType={eventType}
      selectedSlot={selectedSlot}
      attendeeName="Visitor"
      attendeeEmail="visitor@example.com"
      hostName="Example Studio"
      calendarInvite={calendarInvite}
    />
  )
}

describe('BookingConfirmation', () => {
  it('names the calendar invitation only when a calendar event exists', () => {
    const { unmount } = show(true)
    expect(screen.getByText(/A calendar invitation has been sent to/)).toBeInTheDocument()
    expect(screen.getByText('Google Meet (link in calendar invite)')).toBeInTheDocument()
    unmount()

    show(false)
    expect(screen.getByText(/A confirmation email has been sent to/)).toBeInTheDocument()
    expect(screen.queryByText(/calendar invitation/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Google Meet/)).not.toBeInTheDocument()
  })

  it('keeps the meet link without a calendar invite when one exists', () => {
    show(false, 'https://meet.example.com/abc')
    expect(screen.getAllByRole('link', { name: /Join Google Meet/ }).length).toBeGreaterThan(0)
  })

  it('asks the visitor to reply to the email instead of guessing an address', () => {
    show(false)
    expect(screen.getByText('Need to make changes? Reply to your confirmation email.')).toBeInTheDocument()
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull()
    expect(screen.queryByText(/Contact /)).not.toBeInTheDocument()
  })
})

describe('BookingForm calendar invite flag', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  let onSuccess: ReturnType<typeof vi.fn<(booking: { id: string; calendarInvite: boolean }) => void>>

  beforeEach(() => {
    onSuccess = vi.fn()
  })

  async function submitWith(response: Record<string, unknown>) {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => response }) as unknown as typeof fetch
    render(
      <BookingForm
        username="svc"
        eventType={{ id: 'evt-free', name: 'Intro call', duration: 30 }}
        selectedSlot={{ date: '2030-01-07', start: selectedSlot.start, end: selectedSlot.end }}
        hostName="Example Studio"
        onBack={() => {}}
        onSuccess={onSuccess}
      />
    )
    fireEvent.change(screen.getByPlaceholderText('John Doe'), { target: { value: 'Visitor' } })
    fireEvent.change(screen.getByPlaceholderText('john@example.com'), { target: { value: 'visitor@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: /confirm booking/i }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
    return onSuccess.mock.calls[0][0]
  }

  it('is false when the booking has no calendar event', async () => {
    expect(await submitWith({ bookingId: 'b-1' })).toMatchObject({ id: 'b-1', calendarInvite: false })
  })

  it('is true when the booking has a calendar event', async () => {
    expect(await submitWith({ bookingId: 'b-2', calendarEventId: 'evt-1' })).toMatchObject({ id: 'b-2', calendarInvite: true })
  })

  it('passes on the location the server returned for the confirmation', async () => {
    expect(await submitWith({ bookingId: 'b-3', location: 'Phone call (512-555-0100)' })).toMatchObject({
      id: 'b-3',
      location: 'Phone call (512-555-0100)',
    })
  })
})
