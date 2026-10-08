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
  default: () => <div data-testid="time-picker" />,
}))

import BookingClient, { type IntakeQuestion } from '@/app/[username]/BookingClient'

const user = { name: 'Host', welcomeMessage: 'Pick a service.' }

const build = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'build',
  name: 'Site build',
  description: 'A small site.',
  duration: 30,
  color: 'violet',
}
const intro = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'intro',
  name: 'Intro call',
  description: 'A short call.',
  duration: 30,
  color: 'blue',
}

const questions: IntakeQuestion[] = [
  {
    id: 'q1',
    prompt: 'What do you need?',
    options: [{ id: 'q1-a', label: 'A new site', eventTypeId: build.id, reason: 'A build covers it.' }],
  },
  {
    id: 'q2',
    prompt: 'How soon do you need it?',
    options: [{ id: 'q2-a', label: 'This month', eventTypeId: build.id, reason: 'You are ready.' }],
  },
]

const SUGGESTION_LINK = 'Rather not book a time? Ask us to get in touch instead.'
const LIST_LINK = 'Not ready to book? Ask us to get in touch instead.'

function answerQuestions() {
  fireEvent.click(screen.getByRole('button', { name: 'A new site' }))
  fireEvent.click(screen.getByRole('button', { name: 'This month' }))
}

describe('BookingClient inquiry', () => {
  const originalFetch = global.fetch
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn().mockImplementation(async (url: string) =>
      url === '/api/inquiries'
        ? { ok: true, json: async () => ({ success: true, inquiryId: 'inq-1' }) }
        : { ok: true, json: async () => ({}) }
    )
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  function inquiryBody() {
    const call = fetchMock.mock.calls.find(([url]) => url === '/api/inquiries')
    expect(call).toBeDefined()
    return JSON.parse((call![1] as RequestInit).body as string)
  }

  it('offers the link under the suggestion and goes back there from the form', () => {
    render(<BookingClient username="host" user={user} eventTypes={[build, intro]} intakeQuestions={questions} />)
    answerQuestions()

    expect(screen.getByText('Our suggestion for you')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'See all services' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: SUGGESTION_LINK }))

    expect(screen.getByText('Tell us how to reach you')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Our suggestion for you')).toBeInTheDocument()
  })

  it('offers the link under the full list, with or without questions', () => {
    const { unmount } = render(<BookingClient username="host" user={user} eventTypes={[build, intro]} intakeQuestions={questions} />)
    fireEvent.click(screen.getByRole('button', { name: 'Skip the questions and see every service' }))
    expect(screen.getByRole('button', { name: 'Not sure which one? Answer the questions instead' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: LIST_LINK }))
    expect(screen.getByText('Tell us how to reach you')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getAllByTestId('event-type-card')).toHaveLength(2)
    unmount()

    render(<BookingClient username="host" user={user} eventTypes={[build, intro]} />)
    fireEvent.click(screen.getByRole('button', { name: LIST_LINK }))
    expect(screen.getByText('Tell us how to reach you')).toBeInTheDocument()
  })

  it('shows the field that matches the chosen channel', () => {
    render(<BookingClient username="host" user={user} eventTypes={[build, intro]} />)
    fireEvent.click(screen.getByRole('button', { name: LIST_LINK }))

    expect(screen.queryByLabelText('Email address')).toBeNull()
    expect(screen.queryByLabelText('Mobile number')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Text' }))
    expect(screen.getByLabelText('Mobile number')).toHaveAttribute('type', 'tel')
    expect(screen.queryByLabelText('Email address')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Email' }))
    expect(screen.getByLabelText('Email address')).toHaveAttribute('type', 'email')
    expect(screen.queryByLabelText('Mobile number')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Phone call' }))
    expect(screen.getByLabelText('Phone number')).toHaveAttribute('type', 'tel')
    expect(screen.queryByLabelText('Mobile number')).toBeNull()
  })

  it('sends the answers and the suggested service, then echoes the channel back', async () => {
    render(<BookingClient username="host" user={user} eventTypes={[build, intro]} intakeQuestions={questions} />)
    answerQuestions()
    fireEvent.click(screen.getByRole('button', { name: SUGGESTION_LINK }))

    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat Visitor' } })
    fireEvent.click(screen.getByRole('button', { name: 'Text' }))
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '555 123 4567' } })
    fireEvent.change(screen.getByLabelText(/Anything you want to tell us/), { target: { value: 'After five.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(screen.getByTestId('inquiry-sent')).toBeInTheDocument())
    expect(screen.getByTestId('inquiry-sent')).toHaveTextContent('Got it. We will reach out by text at 555 123 4567.')

    expect(inquiryBody()).toEqual({
      username: 'host',
      eventTypeId: build.id,
      name: 'Pat Visitor',
      contactPreference: 'text',
      phone: '555 123 4567',
      message: 'After five.',
      intakeAnswers: [
        { question: 'What do you need?', answer: 'A new site' },
        { question: 'How soon do you need it?', answer: 'This month' },
      ],
      'cf-turnstile-response': 'test-token',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Back to the services' }))
    expect(screen.getAllByTestId('event-type-card')).toHaveLength(2)
  })

  it('confirms an email inquiry with the address', async () => {
    render(<BookingClient username="host" user={user} eventTypes={[build, intro]} />)
    fireEvent.click(screen.getByRole('button', { name: LIST_LINK }))
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat' } })
    fireEvent.click(screen.getByRole('button', { name: 'Email' }))
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'pat@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(screen.getByTestId('inquiry-sent')).toHaveTextContent('Got it. We will reach out by email at pat@example.com.'))
    const body = inquiryBody()
    expect(body).toMatchObject({ contactPreference: 'email', email: 'pat@example.com' })
    expect(body.phone).toBeUndefined()
    expect(body.intakeAnswers).toBeUndefined()
    expect(body.eventTypeId).toBeUndefined()
  })

  it('shows the error and stays on the form when the send is refused', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/inquiries'
        ? { ok: false, json: async () => ({ error: 'Verification failed. Please try again.' }) }
        : { ok: true, json: async () => ({}) }
    )
    render(<BookingClient username="host" user={user} eventTypes={[build, intro]} />)
    fireEvent.click(screen.getByRole('button', { name: LIST_LINK }))
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat' } })
    fireEvent.click(screen.getByRole('button', { name: 'Phone call' }))
    fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '5551234567' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(screen.getByText('Verification failed. Please try again.')).toBeInTheDocument())
    expect(screen.getByText('Tell us how to reach you')).toBeInTheDocument()
  })
})
