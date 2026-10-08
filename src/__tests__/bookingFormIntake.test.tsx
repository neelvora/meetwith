import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useEffect } from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('@/components/TurnstileWidget', () => ({
  TurnstileWidget: ({ onVerify }: { onVerify: (token: string) => void }) => {
    useEffect(() => onVerify('test-token'), [onVerify])
    return null
  },
}))

import BookingForm from '@/app/[username]/BookingForm'

const eventType = { id: 'evt-free', name: 'Intro call', duration: 30 }
const selectedSlot = { date: '2030-01-07', start: '2030-01-07T15:00:00.000Z', end: '2030-01-07T15:30:00.000Z' }

function submit(intakeAnswers?: Array<{ question: string; answer: string }>) {
  render(
    <BookingForm
      username="host"
      eventType={eventType}
      selectedSlot={selectedSlot}
      hostName="Host"
      intakeAnswers={intakeAnswers}
      onBack={() => {}}
      onSuccess={() => {}}
    />
  )
  fireEvent.change(screen.getByPlaceholderText('John Doe'), { target: { value: 'Visitor' } })
  fireEvent.change(screen.getByPlaceholderText('john@example.com'), { target: { value: 'visitor@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: /confirm booking/i }))
}

describe('BookingForm intake answers', () => {
  const originalFetch = global.fetch
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ bookingId: 'b-1' }) })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function sentBody() {
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/bookings')
    return JSON.parse((init as RequestInit).body as string)
  }

  it('sends the answers with the booking', async () => {
    const answers = [{ question: 'What is your budget?', answer: 'Budget < $500 and > $100' }]
    submit(answers)

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(sentBody()).toMatchObject({ eventTypeId: 'evt-free', intakeAnswers: answers, 'cf-turnstile-response': 'test-token' })
  })

  it('leaves intakeAnswers out when there are none', async () => {
    submit([])

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(sentBody()).not.toHaveProperty('intakeAnswers')
  })
})
