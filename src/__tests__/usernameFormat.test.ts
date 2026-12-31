// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, getServerSession, syncPendingPayment } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  getServerSession: vi.fn(),
  syncPendingPayment: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/lib/calendar/storeAccount', () => ({ upsertGoogleCalendarAccount: vi.fn() }))
vi.mock('@/lib/turnstile', () => ({
  TURNSTILE_TOKEN_FIELD: 'cf-turnstile-response',
  verifyTurnstile: vi.fn().mockResolvedValue({ ok: true }),
  turnstileRejection: vi.fn(),
}))
vi.mock('@/lib/payments/confirm', () => ({ syncPendingPayment }))

import { NextRequest } from 'next/server'
import { POST as signUp } from '@/app/api/auth/signup/route'
import { POST as saveSettings } from '@/app/api/settings/route'
import { GET as checkoutCancel } from '@/app/api/stripe/checkout/cancel/route'
import { isReservedUsername, pickAvailableUsername } from '@/lib/usernames'

// The rule settings applies when someone picks a name
const USERNAME_RULE = /^[a-z0-9_-]{3,30}$/

function signup(email: string) {
  return signUp(new NextRequest('http://localhost:3000/api/auth/signup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'long-enough-pw', 'cf-turnstile-response': 'ok' }),
  }))
}

function saveProfile(profile: Record<string, unknown>) {
  return saveSettings(new NextRequest('http://localhost:3000/api/settings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ section: 'profile', profile }),
  }))
}

const userByEmail = (email: string) => db.current.rows('users').find((row) => row.email === email)

describe('a username made from an email', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({ users: [], availability_rules: [] })
  })

  it.each([
    'first.last@gmail.com',
    'x+tag@example.com',
    '/evil.example@example.com',
    '\\\\evil.example@example.com',
    'n\u0435\u0435l@example.com',
    'neel\u200b@example.com',
    'a@example.com',
    '..@example.com',
    `${'a'.repeat(64)}@example.com`,
  ])('%s gets a name that fits the username rule and is not reserved', async (email) => {
    const res = await signup(email)

    expect(res.status).toBe(200)
    const name = userByEmail(email.toLowerCase().trim())!.username as string
    expect(name).toMatch(USERNAME_RULE)
    expect(isReservedUsername(name)).toBe(false)
  })

  it('turns other characters into dashes', async () => {
    await signup('first.last@gmail.com')

    expect(userByEmail('first.last@gmail.com')!.username).toBe('first-last')
  })

  it('falls back to user and four digits when too little of the email is usable', async () => {
    await signup('a@example.com')

    expect(userByEmail('a@example.com')!.username).toMatch(/^user\d{4}$/)
  })

  it('still uses a plain email name as it is', async () => {
    await signup('pat@example.com')

    expect(userByEmail('pat@example.com')!.username).toBe('pat')
  })

  it('still fits the rule when every name it tries is taken', async () => {
    const everythingTaken = {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'someone' } }) }) }) }),
    } as unknown as SupabaseClient

    expect(await pickAvailableUsername(everythingTaken, `${'a'.repeat(64)}@example.com`)).toMatch(USERNAME_RULE)
    expect(await pickAvailableUsername(everythingTaken, 'a@example.com')).toMatch(USERNAME_RULE)
  })
})

describe('saving settings with a name given out before the rule', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({
      users: [
        { id: 'u', email: 'first.last@gmail.com', username: 'first.last', show_live_status: false },
        { id: 'other', email: 'other@example.com', username: 'taken-name' },
      ],
    })
    getServerSession.mockReset().mockResolvedValue({ user: { id: 'u', email: 'first.last@gmail.com' } })
  })

  it('saves the profile when the name sent is the one already held', async () => {
    const res = await saveProfile({ name: 'F L', username: 'first.last', show_live_status: true })

    expect(res.status).toBe(200)
    expect(userByEmail('first.last@gmail.com')).toMatchObject({ username: 'first.last', name: 'F L', show_live_status: true })
  })

  it('still refuses a new name that breaks the rule', async () => {
    const res = await saveProfile({ username: 'new.dotted' })

    expect(res.status).toBe(400)
    expect(userByEmail('first.last@gmail.com')!.username).toBe('first.last')
  })

  it('still refuses a name another account holds', async () => {
    const res = await saveProfile({ username: 'taken-name' })

    expect(res.status).toBe(409)
    expect(userByEmail('first.last@gmail.com')!.username).toBe('first.last')
  })
})

describe('the Checkout back link for an old odd username', () => {
  beforeEach(() => {
    vi.stubEnv('APP_BASE_URL', 'https://www.meetwith.dev')
  })

  afterEach(() => vi.unstubAllEnvs())

  it.each(['/evil.example', '\\evil.example'])('stays on this site for %s', async (username) => {
    db.current = new FakeSupabase({
      users: [{ id: 'h', email: 'h@example.com', username }],
      payments: [{ id: 'pay-1', user_id: 'h', booking_id: 'bk-1', stripe_checkout_session_id: 'cs_1' }],
    })

    for (const state of ['released', 'pending']) {
      syncPendingPayment.mockResolvedValue(state)
      const res = await checkoutCancel(new NextRequest('http://localhost:3000/api/stripe/checkout/cancel?booking=bk-1&session=cs_1'))
      expect(new URL(res.headers.get('location')!).host).toBe('www.meetwith.dev')
    }
  })
})
