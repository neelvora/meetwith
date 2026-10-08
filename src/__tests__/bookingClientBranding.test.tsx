import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

vi.mock('@/components/TurnstileWidget', () => ({
  TurnstileWidget: () => null,
}))
vi.mock('@/app/[username]/TimeSlotPicker', () => ({
  default: () => <div data-testid="time-picker" />,
}))

import BookingClient from '@/app/[username]/BookingClient'
import { displayName } from '@/lib/branding'

const intro = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'intro',
  name: 'Intro call',
  description: 'A short call.',
  duration: 30,
  color: 'blue',
}

const LIST_LINK = 'Not ready to book? Ask us to get in touch instead.'

function userFor(businessName: string | null, image?: string) {
  return {
    name: displayName({ name: 'Test Owner', business_name: businessName }, 'svc'),
    businessName,
    username: 'svc',
    image,
    welcomeMessage: 'Pick a service.',
  }
}

describe('BookingClient branding', () => {
  it('shows the business name in the heading and on the inquiry form when one is set', () => {
    render(<BookingClient username="svc" user={userFor('Example Studio')} eventTypes={[intro]} />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Example Studio')
    expect(screen.queryByText(/Test Owner/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: LIST_LINK }))
    expect(screen.getByText('Tell us how to reach you')).toBeInTheDocument()
    expect(screen.getByText('No time slot needed. Leave your details and Example Studio will get in touch.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Example Studio')
  })

  it("shows the owner's name everywhere when no business name is set", () => {
    render(<BookingClient username="svc" user={userFor(null)} eventTypes={[intro]} />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Test Owner')

    fireEvent.click(screen.getByRole('button', { name: LIST_LINK }))
    expect(screen.getByText('No time slot needed. Leave your details and Test Owner will get in touch.')).toBeInTheDocument()
  })

  it('keeps the heading on the time picker step', () => {
    render(<BookingClient username="svc" user={userFor('Example Studio')} eventTypes={[intro]} initialServiceSlug="intro" />)
    expect(screen.getByTestId('time-picker')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Example Studio')
  })

  it('shows the profile photo when there is one, and the first letter when not', () => {
    const { unmount } = render(
      <BookingClient username="svc" user={userFor('Example Studio', 'https://images.example.com/photo.png')} eventTypes={[intro]} />
    )
    const photo = screen.getByRole('img', { name: 'Example Studio' })
    expect(photo).toHaveAttribute('src', 'https://images.example.com/photo.png')
    unmount()

    render(<BookingClient username="svc" user={userFor('Example Studio')} eventTypes={[intro]} />)
    expect(screen.queryByRole('img', { name: 'Example Studio' })).not.toBeInTheDocument()
    expect(screen.getByText('E')).toBeInTheDocument()
  })
})
