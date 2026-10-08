import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import BookingClient, { type IntakeQuestion } from '@/app/[username]/BookingClient'

vi.mock('@/app/[username]/TimeSlotPicker', () => ({
  default: ({ eventType }: { eventType: { name: string } }) => <div data-testid="time-picker">Times for {eventType.name}</div>,
}))

const user = { name: 'Neel', welcomeMessage: 'Pick a service.' }

const build = {
  id: 'svc-build',
  slug: 'site-build',
  name: 'Site build',
  description: 'A small site, built and launched.',
  duration: 30,
  color: 'violet',
  isPaid: true,
  priceCents: 125000,
  currency: 'usd',
  deliverable: 'A one page site',
  deliveryTime: '2 weeks',
  monthlyFeeCents: null,
}

const intro = {
  id: 'svc-intro',
  slug: 'intro',
  name: 'Intro call',
  description: 'Twenty minutes to talk it through.',
  duration: 30,
  color: 'blue',
  isPaid: false,
  priceCents: null,
  currency: 'usd',
  deliverable: '',
  deliveryTime: '',
  monthlyFeeCents: null,
}

const questions: IntakeQuestion[] = [
  {
    id: 'q1',
    prompt: 'What do you need?',
    options: [
      { id: 'q1-a', label: 'A new site', eventTypeId: 'svc-build', reason: 'A build covers design and launch.' },
      { id: 'q1-b', label: 'Not sure yet', eventTypeId: null, reason: null },
    ],
  },
  {
    id: 'q2',
    prompt: 'When do you want to start?',
    options: [
      { id: 'q2-a', label: 'This month', eventTypeId: 'svc-build', reason: 'You are ready to go.' },
      { id: 'q2-b', label: 'Just looking', eventTypeId: null, reason: null },
    ],
  },
]

describe('BookingClient intake', () => {
  const originalFetch = global.fetch
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({ json: async () => ({}) })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('suggests one service with its reason after the questions', () => {
    render(<BookingClient username="neel" user={user} eventTypes={[build, intro]} intakeQuestions={questions} />)

    expect(screen.getByText('Question 1 of 2')).toBeInTheDocument()
    expect(screen.queryAllByTestId('event-type-card')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'A new site' }))
    expect(screen.getByText('Question 2 of 2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'This month' }))

    expect(screen.getByText('Our suggestion for you')).toBeInTheDocument()
    const cards = screen.getAllByTestId('event-type-card')
    expect(cards).toHaveLength(1)
    expect(cards[0]).toHaveTextContent('Site build')
    expect(screen.getByTestId('suggestion-reason')).toHaveTextContent('A build covers design and launch.')
    expect(screen.getByRole('button', { name: 'See all services' })).toBeInTheDocument()

    const tracked = fetchMock.mock.calls
      .filter(([url]) => url === '/api/analytics/track')
      .map(([, init]) => JSON.parse((init as RequestInit).body as string).eventType)
    expect(tracked.filter((t) => t === 'intake_started')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Book this' }))
    expect(screen.getByTestId('time-picker')).toHaveTextContent('Times for Site build')
  })

  it('shows every service when the visitor skips the questions', () => {
    render(<BookingClient username="neel" user={user} eventTypes={[build, intro]} intakeQuestions={questions} />)

    fireEvent.click(screen.getByRole('button', { name: 'Skip the questions and see every service' }))

    expect(screen.getAllByTestId('event-type-card')).toHaveLength(2)
    expect(screen.queryByText(/could not narrow it down/)).toBeNull()
    // The welcome line belongs to the list, not the questions
    expect(screen.getByText('Pick a service.')).toBeInTheDocument()
  })

  it('lets a visitor go back to the questions from the full list', () => {
    render(<BookingClient username="neel" user={user} eventTypes={[build, intro]} intakeQuestions={questions} />)

    expect(screen.queryByText('Pick a service.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Skip the questions and see every service' }))
    fireEvent.click(screen.getByRole('button', { name: 'Not sure which one? Answer the questions instead' }))

    expect(screen.getByText('Question 1 of 2')).toBeInTheDocument()
    expect(screen.queryAllByTestId('event-type-card')).toHaveLength(0)
  })

  it('lands on the full list with a short line when no answer maps to a service', () => {
    render(<BookingClient username="neel" user={user} eventTypes={[build, intro]} intakeQuestions={questions} />)

    fireEvent.click(screen.getByRole('button', { name: 'Not sure yet' }))
    fireEvent.click(screen.getByRole('button', { name: 'Just looking' }))

    expect(screen.queryByText('Our suggestion for you')).toBeNull()
    expect(screen.getByText('We could not narrow it down from your answers. Here is everything we offer.')).toBeInTheDocument()
    expect(screen.getAllByTestId('event-type-card')).toHaveLength(2)
  })

  it('starts on the list exactly as before when there are no questions', () => {
    render(<BookingClient username="neel" user={user} eventTypes={[build, intro]} />)

    expect(screen.queryByText(/Question 1 of/)).toBeNull()
    expect(screen.queryByText(/Skip the questions/)).toBeNull()
    expect(screen.getAllByTestId('event-type-card')).toHaveLength(2)
    expect(screen.getByText('Pick a service.')).toBeInTheDocument()
  })
})
