import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import BookingClient, { describePrice } from '@/app/[username]/BookingClient'

const user = { name: 'Neel', welcomeMessage: 'Pick a service.' }

const paid = {
  id: 'evt-paid',
  slug: 'site-build',
  name: 'Site build',
  description: 'A small site, built and launched.',
  duration: 30,
  color: 'violet',
  isPaid: true,
  priceCents: 125000,
  currency: 'usd',
  deliverable: 'A one page site on your domain',
  deliveryTime: '2 weeks',
  monthlyFeeCents: 2500,
}

const free = {
  id: 'evt-free',
  slug: 'intro',
  name: 'Intro call',
  description: 'Twenty minutes to talk it through.',
  duration: 20,
  color: 'blue',
  isPaid: false,
  priceCents: null,
  currency: 'usd',
  deliverable: '',
  deliveryTime: '',
  monthlyFeeCents: null,
}

describe('BookingClient prices', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({ json: async () => ({}) }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('shows the price, deliverable and delivery time for a paid service', () => {
    render(<BookingClient username="neel" user={user} eventTypes={[paid]} />)

    expect(screen.getByTestId('service-price')).toHaveTextContent('$1,250.00 plus $25.00 a month')
    expect(screen.getByText('A one page site on your domain')).toBeInTheDocument()
    expect(screen.getByText('Delivered in 2 weeks')).toBeInTheDocument()
  })

  it('shows no price line for a free event type', () => {
    render(<BookingClient username="neel" user={user} eventTypes={[free]} />)

    expect(screen.queryByTestId('service-price')).toBeNull()
    expect(screen.queryByText(/Delivered in/)).toBeNull()
    expect(screen.getByText('Intro call')).toBeInTheDocument()
  })

  it('describes a price only when the type is paid and priced', () => {
    expect(describePrice(paid)).toBe('$1,250.00 plus $25.00 a month')
    expect(describePrice({ ...paid, monthlyFeeCents: null })).toBe('$1,250.00')
    expect(describePrice(free)).toBeNull()
    expect(describePrice({ ...paid, priceCents: null })).toBeNull()
    expect(describePrice({ ...paid, isPaid: false })).toBeNull()
  })
})
