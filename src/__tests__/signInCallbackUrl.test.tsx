import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { push, signIn, search } = vi.hoisted(() => ({
  push: vi.fn(),
  signIn: vi.fn(),
  search: { current: '' },
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(search.current),
}))
vi.mock('next-auth/react', () => ({ signIn }))
vi.mock('@/components/TurnstileWidget', () => ({
  TurnstileWidget: ({ onVerify }: { onVerify: (token: string) => void }) => (
    <button type="button" onClick={() => onVerify('turnstile-token')}>verify</button>
  ),
}))

import SignInPage from '@/app/auth/signin/page'

const ATTACK = "javascript:fetch('/api/settings').then(r=>r.text())"

function fillAndSubmit() {
  fireEvent.change(screen.getByPlaceholderText('Email address'), { target: { value: 'host@example.com' } })
  fireEvent.change(screen.getByPlaceholderText(/password/i), { target: { value: 'a-good-password' } })
  fireEvent.submit(screen.getByPlaceholderText('Email address').closest('form')!)
}

describe('sign-in page callbackUrl', () => {
  beforeEach(() => {
    push.mockReset()
    signIn.mockReset().mockResolvedValue({ ok: true, error: undefined })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([ATTACK, '//evil.example', '/\\evil.example', 'https://evil.example'])(
    'sends a password sign-in with callbackUrl %j to the dashboard',
    async (callbackUrl) => {
      search.current = new URLSearchParams({ callbackUrl }).toString()
      render(<SignInPage />)

      fillAndSubmit()

      await waitFor(() => expect(push).toHaveBeenCalled())
      expect(push).toHaveBeenCalledWith('/dashboard')
    }
  )

  it('sends a new account to the dashboard instead of a javascript: callbackUrl', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    vi.stubGlobal('fetch', fetchMock)
    search.current = new URLSearchParams({ callbackUrl: ATTACK }).toString()
    render(<SignInPage />)

    fireEvent.click(screen.getByText('Sign up'))
    fillAndSubmit()

    await waitFor(() => expect(push).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/signup', expect.anything())
    expect(push).toHaveBeenCalledWith('/dashboard')
  })

  it('keeps a path on this site', async () => {
    search.current = 'callbackUrl=/dashboard/calendars'
    render(<SignInPage />)

    fillAndSubmit()

    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard/calendars'))
  })

  it('keeps a full URL on this site as its path', async () => {
    search.current = new URLSearchParams({ callbackUrl: `${window.location.origin}/dashboard/calendars?tab=2` }).toString()
    render(<SignInPage />)

    fillAndSubmit()

    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard/calendars?tab=2'))
  })

  it('passes a full URL on this site to Google sign-in as its path', () => {
    search.current = new URLSearchParams({ callbackUrl: `${window.location.origin}/dashboard/calendars` }).toString()
    render(<SignInPage />)

    fireEvent.click(screen.getByText('Continue with Google'))

    expect(signIn).toHaveBeenCalledWith('google', { callbackUrl: '/dashboard/calendars' })
  })

  it('passes only a safe callbackUrl to Google sign-in', () => {
    search.current = new URLSearchParams({ callbackUrl: '//evil.example' }).toString()
    render(<SignInPage />)

    fireEvent.click(screen.getByText('Continue with Google'))

    expect(signIn).toHaveBeenCalledWith('google', { callbackUrl: '/dashboard' })
  })
})
