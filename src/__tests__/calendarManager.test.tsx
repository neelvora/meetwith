import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import CalendarManager from '@/app/dashboard/calendars/CalendarManager'
import type { CalendarAccountSummary } from '@/types'

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'user-1' } }, status: 'authenticated' }),
  signIn: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}))

function createAccount(overrides: Partial<CalendarAccountSummary> = {}): CalendarAccountSummary {
  return {
    id: 'cal-1',
    user_id: 'user-1',
    provider: 'google',
    provider_account_id: 'google-123',
    account_email: 'host@example.com',
    calendar_id: 'primary',
    calendar_name: 'Primary Calendar',
    is_primary: true,
    include_in_availability: true,
    write_to_calendar: true,
    disconnected_at: null,
    last_error: null,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

const accounts = [
  createAccount(),
  createAccount({
    id: 'cal-2',
    provider_account_id: 'google-456',
    account_email: 'second@example.com',
    is_primary: false,
    write_to_calendar: false,
    disconnected_at: '2026-09-07T21:57:00Z',
    last_error: 'invalid_grant',
  }),
]

describe('CalendarManager with accounts that carry no tokens', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = vi.fn().mockImplementation(async (url: string) => ({
      json: async () =>
        url.startsWith('/api/calendars/google/list')
          ? { calendars: [{ id: url.split('accountId=')[1], summary: 'Work' }] }
          : { accounts },
    })) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('renders every account with its email and status', async () => {
    render(<CalendarManager />)

    expect(await screen.findByText('host@example.com')).toBeInTheDocument()
    expect(screen.getByText('second@example.com')).toBeInTheDocument()
    expect(screen.getByText('Primary')).toBeInTheDocument()
    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    expect(screen.getByText(/Disconnected since Sep 7, 2026/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeInTheDocument()
    expect(screen.getByText('Checking 2 calendars for conflicts')).toBeInTheDocument()
  })
})
