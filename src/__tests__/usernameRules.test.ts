// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { JWT } from 'next-auth/jwt'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, getServerSession } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  getServerSession: vi.fn(),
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

import { NextRequest } from 'next/server'
import { authOptions } from '@/lib/auth'
import { POST as saveSettings } from '@/app/api/settings/route'
import { GET as checkUsername } from '@/app/api/settings/check-username/route'
import { POST as signUp } from '@/app/api/auth/signup/route'

const GOOGLE_ACCOUNT = {
  provider: 'google',
  type: 'oauth',
  providerAccountId: 'google-1',
  access_token: 'google-access',
  refresh_token: 'google-refresh',
  scope: 'openid email profile',
}

function googleSignIn(email: string) {
  return authOptions.callbacks!.jwt!({
    token: { email, name: 'New Person', sub: 'google-1' } as JWT,
    account: GOOGLE_ACCOUNT,
  } as never)
}

function saveUsername(username: string) {
  return saveSettings(
    new NextRequest('http://localhost:3000/api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ section: 'profile', profile: { username } }),
    })
  )
}

function userByEmail(email: string) {
  return db.current.rows('users').find((row) => row.email === email)
}

describe('usernames', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({
      users: [
        { id: 'owner', email: 'owner@example.com', username: 'owner' },
        { id: 'other', email: 'jsmith@company.com', username: 'jsmith' },
      ],
    })
    db.current.unique = { users: ['email', 'username'] }
    getServerSession.mockReset().mockResolvedValue({ user: { id: 'owner', email: 'owner@example.com' } })
  })

  it('refuses a reserved username in settings', async () => {
    const res = await saveUsername('neel')

    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('This username is reserved')
    expect(userByEmail('owner@example.com')!.username).toBe('owner')
  })

  it('lets someone keep a reserved name they already hold', async () => {
    userByEmail('owner@example.com')!.username = 'neel'

    const res = await saveUsername('neel')

    expect(res.status).toBe(200)
  })

  it('still reports a reserved name as unavailable', async () => {
    const res = await checkUsername(new NextRequest('http://localhost:3000/api/settings/check-username?username=neelvora'))

    expect(await res.json()).toMatchObject({ available: false, reason: 'reserved' })
  })

  it('gives a new password account a free name when its email name is reserved', async () => {
    const res = await signUp(
      new NextRequest('http://localhost:3000/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'neel@example.com', password: 'a-long-password', 'cf-turnstile-response': 't' }),
      })
    )

    expect(res.status).toBe(200)
    expect(userByEmail('neel@example.com')!.username).toMatch(/^neel\d{4}$/)
  })

  it('signs in a first-time Google user whose email name is already taken', async () => {
    const token = await googleSignIn('jsmith@gmail.com')

    const created = userByEmail('jsmith@gmail.com')!
    expect(token.dbUserId).toBe(created.id)
    expect(created.username).toMatch(/^jsmith\d{4}$/)
  })

  it('does not give a first-time Google user a reserved name', async () => {
    const token = await googleSignIn('admin@company.com')

    expect(token.dbUserId).toBeDefined()
    expect(userByEmail('admin@company.com')!.username).toMatch(/^admin\d{4}$/)
  })

  it('tries again when another sign-up takes the name first', async () => {
    db.current.failNext('users', 'insert', '23505')

    const token = await googleSignIn('newperson@gmail.com')

    expect(token.dbUserId).toBe(userByEmail('newperson@gmail.com')!.id)
  })
})
