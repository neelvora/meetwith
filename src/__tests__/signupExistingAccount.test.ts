// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/turnstile', () => ({
  TURNSTILE_TOKEN_FIELD: 'cf-turnstile-response',
  verifyTurnstile: vi.fn().mockResolvedValue({ ok: true }),
  turnstileRejection: vi.fn(),
}))

import { NextRequest } from 'next/server'
import { POST as signUp } from '@/app/api/auth/signup/route'

function signup(email: string) {
  return signUp(new NextRequest('http://localhost:3000/api/auth/signup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'long-enough-pw', 'cf-turnstile-response': 'ok' }),
  }))
}

describe('signing up with an email that already has an account', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({
      users: [
        { id: 'g', email: 'google-user@example.com', auth_provider: 'google', username: 'g' },
        { id: 'p', email: 'pw-user@example.com', auth_provider: 'email', username: 'p' },
      ],
    })
  })

  it('gives the same answer whether the account uses Google or a password', async () => {
    const google = await signup('google-user@example.com')
    const password = await signup('pw-user@example.com')

    expect(google.status).toBe(409)
    expect(password.status).toBe(409)
    expect(await google.json()).toEqual(await password.json())
    expect(db.current.rows('users')).toHaveLength(2)
  })
})
