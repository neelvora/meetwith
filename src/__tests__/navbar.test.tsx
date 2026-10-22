import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { name: 'Owner', email: 'owner@example.com' } } }),
  signOut: vi.fn(),
}))
let pathname = '/dashboard/event-types'
vi.mock('next/navigation', () => ({ usePathname: () => pathname }))
vi.mock('@/components/ThemeProvider', () => ({ useTheme: () => ({ resolvedTheme: 'dark', setTheme: vi.fn() }) }))

import { Navbar } from '@/components/Navbar'

describe('dashboard navigation', () => {
  beforeEach(() => {
    pathname = '/dashboard/event-types'
  })

  it('names every icon link so it can be found without its label showing', () => {
    render(<Navbar />)
    for (const label of ['Dashboard', 'Calendars', 'Availability', 'Event Types', 'Intake', 'Bookings', 'Inquiries', 'Links', 'Settings']) {
      expect(screen.getByRole('link', { name: label })).toBeInTheDocument()
    }
    expect(screen.getByRole('link', { name: 'Event Types' })).toHaveAttribute('aria-current', 'page')
  })

  it('opens the full menu from the menu button', () => {
    render(<Navbar />)
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByRole('link', { name: 'Settings' })).toHaveLength(2)
  })
})

describe('nav on public booking pages', () => {
  it.each(['/svc-test', '/svc-test/test-paid-service', '/svc-test/paid/abc'])('renders nothing on %s', path => {
    pathname = path
    const { container } = render(<Navbar />)
    expect(container).toBeEmptyDOMElement()
  })

  it.each(['/', '/dashboard', '/auth/signin', '/beta', '/ics/abc', '/l/abc'])('renders on %s', path => {
    pathname = path
    render(<Navbar />)
    expect(screen.getByRole('navigation')).toBeInTheDocument()
  })
})
