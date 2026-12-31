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

const HINT = 'Used Continue with Google before? Sign in with Google instead.'
const EMAIL = 'host@example.com'

function fillAndSubmit() {
  fireEvent.change(screen.getByPlaceholderText('Email address'), { target: { value: EMAIL } })
  fireEvent.change(screen.getByPlaceholderText(/password/i), { target: { value: 'a-good-password' } })
  fireEvent.submit(screen.getByPlaceholderText('Email address').closest('form')!)
}

describe('the Google hint under a password sign-in error', () => {
  beforeEach(() => {
    search.current = ''
    push.mockReset()
    signIn.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['a wrong email or password', 'CredentialsSignin', 'Invalid email or password'],
    ['too many attempts', 'Too many sign-in attempts. Try again in a few minutes.', 'Too many sign-in attempts. Try again in a few minutes.'],
  ])('shows the same line after %s, naming no account', async (_label, error, message) => {
    signIn.mockResolvedValue({ ok: false, error })
    render(<SignInPage />)

    fillAndSubmit()

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.getByText(HINT).textContent).toBe(HINT)
    expect(document.body.textContent).not.toContain(EMAIL)
  })

  it('shows it when the sign-in request itself fails', async () => {
    signIn.mockRejectedValue(new Error('network down'))
    render(<SignInPage />)

    fillAndSubmit()

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument()
    expect(screen.getByText(HINT)).toBeInTheDocument()
  })

  it('shows it when the page opens after a failed password sign-in', () => {
    search.current = 'error=CredentialsSignin'
    render(<SignInPage />)

    expect(screen.getByText('Invalid email or password')).toBeInTheDocument()
    expect(screen.getByText(HINT)).toBeInTheDocument()
  })

  it('does not show it before anything has failed or after a sign-in that works', async () => {
    signIn.mockResolvedValue({ ok: true, error: undefined })
    render(<SignInPage />)
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()

    fillAndSubmit()

    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard'))
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()
  })

  it('does not show it for an error creating an account', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'Email already registered' }) }))
    render(<SignInPage />)

    fireEvent.click(screen.getByText('Sign up'))
    fillAndSubmit()

    expect(await screen.findByText('Email already registered')).toBeInTheDocument()
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()
  })

  it('clears it when switching to creating an account after a failed sign-in', async () => {
    signIn.mockResolvedValue({ ok: false, error: 'CredentialsSignin' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: 'Email already registered' }) }))
    render(<SignInPage />)

    fillAndSubmit()
    expect(await screen.findByText(HINT)).toBeInTheDocument()

    fireEvent.click(screen.getByText('Sign up'))
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()

    fillAndSubmit()
    expect(await screen.findByText('Email already registered')).toBeInTheDocument()
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()
  })
})
