import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useEffect } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('@/components/TurnstileWidget', () => ({
  TurnstileWidget: ({ onVerify }: { onVerify: (token: string) => void }) => {
    useEffect(() => onVerify('test-token'), [onVerify])
    return null
  },
}))
vi.mock('@/app/[username]/TimeSlotPicker', () => ({
  default: ({
    eventType,
    onBack,
    onBook,
  }: {
    eventType: { name: string }
    onBack: () => void
    onBook: (slot: { date: string; start: string; end: string; timezone: string }) => void
  }) => (
    <div data-testid="time-picker">
      Times for {eventType.name}
      <button type="button" onClick={onBack}>Back from times</button>
      <button
        type="button"
        onClick={() =>
          onBook({
            date: '2030-01-07',
            start: '2030-01-07T15:00:00.000Z',
            end: '2030-01-07T15:30:00.000Z',
            timezone: 'America/Chicago',
          })
        }
      >
        Pick a time
      </button>
    </div>
  ),
}))

import BookingClient, { type IntakeQuestion } from '@/app/[username]/BookingClient'

const user = { name: 'Host', welcomeMessage: 'Pick a service.' }

const paid = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'test-paid-service',
  name: 'Test paid service',
  description: 'A paid service.',
  duration: 30,
  color: 'violet',
}
const intro = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'free-intro-call',
  name: 'Free intro call',
  description: 'A short call.',
  duration: 30,
  color: 'blue',
}

const questions: IntakeQuestion[] = [
  {
    id: 'q1',
    prompt: 'What do you need?',
    options: [{ id: 'q1-a', label: 'A new site', eventTypeId: paid.id, reason: 'A build covers it.' }],
  },
]

describe('BookingClient opened from a short link', () => {
  const originalFetch = global.fetch
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ bookingId: 'b-1' }) })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function bodiesTo(url: string) {
    return fetchMock.mock.calls
      .filter(([called]) => called === url)
      .map(([, init]) => JSON.parse((init as RequestInit).body as string))
  }

  it('starts on the times for the linked service and Back goes to the full list', () => {
    render(
      <BookingClient
        username="svc-test"
        user={user}
        eventTypes={[paid, intro]}
        intakeQuestions={questions}
        initialServiceSlug="test-paid-service"
      />
    )

    expect(screen.getByTestId('time-picker')).toHaveTextContent('Times for Test paid service')
    expect(screen.queryByText(/Question 1 of/)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Back from times' }))
    expect(screen.getAllByTestId('event-type-card')).toHaveLength(2)
    expect(screen.getByText('Pick a service.')).toBeInTheDocument()
  })

  it('starts as usual when the service in the link is not one of the services', () => {
    render(
      <BookingClient
        username="svc-test"
        user={user}
        eventTypes={[paid, intro]}
        intakeQuestions={questions}
        initialServiceSlug="nope"
      />
    )

    expect(screen.queryByTestId('time-picker')).toBeNull()
    expect(screen.getByText('Question 1 of 1')).toBeInTheDocument()
  })

  it('sends the ref on page_view and intake_started', async () => {
    render(
      <BookingClient
        username="svc-test"
        user={user}
        eventTypes={[paid, intro]}
        intakeQuestions={questions}
        linkRef="qstn2345"
        linkCode="qstn2345"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'A new site' }))

    const events = bodiesTo('/api/analytics/track')
    expect(events.find((e) => e.eventType === 'page_view').eventData).toMatchObject({ ref: 'qstn2345' })
    expect(events.find((e) => e.eventType === 'intake_started').eventData).toMatchObject({ ref: 'qstn2345' })
  })

  it('leaves ref out of the events when there is none', () => {
    render(<BookingClient username="svc-test" user={user} eventTypes={[paid, intro]} intakeQuestions={questions} />)
    fireEvent.click(screen.getByRole('button', { name: 'A new site' }))

    for (const event of bodiesTo('/api/analytics/track')) {
      expect(event.eventData).not.toHaveProperty('ref')
    }
  })

  it('sends the code as linkCode with the booking', async () => {
    render(
      <BookingClient
        username="svc-test"
        user={user}
        eventTypes={[paid, intro]}
        initialServiceSlug="free-intro-call"
        linkRef="srvc2345"
        linkCode="srvc2345"
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Pick a time' }))
    fireEvent.change(screen.getByPlaceholderText('John Doe'), { target: { value: 'Visitor' } })
    fireEvent.change(screen.getByPlaceholderText('john@example.com'), { target: { value: 'visitor@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: /confirm booking/i }))

    await waitFor(() => expect(bodiesTo('/api/bookings')).toHaveLength(1))
    expect(bodiesTo('/api/bookings')[0]).toMatchObject({ eventTypeId: intro.id, linkCode: 'srvc2345' })
  })

  it('sends the code as linkCode with an inquiry', async () => {
    render(
      <BookingClient username="svc-test" user={user} eventTypes={[paid, intro]} linkRef="qstn2345" linkCode="qstn2345" />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Not ready to book? Ask us to get in touch instead.' }))
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Visitor' } })
    fireEvent.click(screen.getByRole('button', { name: 'Email' }))
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'visitor@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(bodiesTo('/api/inquiries')).toHaveLength(1))
    expect(bodiesTo('/api/inquiries')[0]).toMatchObject({ linkCode: 'qstn2345' })
  })
})
