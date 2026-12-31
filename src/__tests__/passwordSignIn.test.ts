// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import bcrypt from 'bcryptjs'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/calendar/storeAccount', () => ({ upsertGoogleCalendarAccount: vi.fn() }))

import { authOptions } from '@/lib/auth'

const PASSWORD = 'the-right-password'
const GENERIC = 'Invalid email or password'
const TOO_MANY = 'Too many sign-in attempts. Try again in a few minutes.'

let ipCounter = 0
function freshIp() {
  ipCounter++
  return `203.0.113.${ipCounter}`
}

function authorize(email: string, password: string, ip: string) {
  const provider = authOptions.providers.find((p) => p.id === 'credentials') as unknown as {
    options: { authorize: (credentials: Record<string, string>, req: unknown) => Promise<unknown> }
  }
  return provider.options.authorize({ email, password }, { headers: { 'x-forwarded-for': `${ip}, 10.0.0.1` } })
}

async function errorOf(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt
    return 'signed in'
  } catch (error) {
    return (error as Error).message
  }
}

describe('password sign-in', () => {
  beforeEach(() => {
    const hash = bcrypt.hashSync(PASSWORD, 4)
    db.current = new FakeSupabase({
      users: [
        { id: 'pw-1', email: 'host@example.com', password_hash: hash, auth_provider: 'email' },
        { id: 'pw-2', email: 'second@example.com', password_hash: hash, auth_provider: 'email' },
        { id: 'pw-3', email: 'third@example.com', password_hash: hash, auth_provider: 'email' },
        { id: 'pw-4', email: 'targeted@example.com', password_hash: hash, auth_provider: 'email' },
        { id: 'g-1', email: 'google-only@example.com', password_hash: null, auth_provider: 'google' },
      ],
    })
  })

  it('gives the same answer for an unknown email, a Google-only account and a wrong password', async () => {
    expect(await errorOf(authorize('nobody@example.com', PASSWORD, freshIp()))).toBe(GENERIC)
    expect(await errorOf(authorize('google-only@example.com', PASSWORD, freshIp()))).toBe(GENERIC)
    expect(await errorOf(authorize('host@example.com', 'wrong-password', freshIp()))).toBe(GENERIC)
  })

  it('checks a password hash even when the account has none, so the answer takes as long', async () => {
    const compare = vi.spyOn(bcrypt, 'compare')

    await errorOf(authorize('nobody@example.com', PASSWORD, freshIp()))
    await errorOf(authorize('google-only@example.com', PASSWORD, freshIp()))

    expect(compare).toHaveBeenCalledTimes(2)
    compare.mockRestore()
  })

  it('signs in with the right password', async () => {
    expect(await authorize('host@example.com', PASSWORD, freshIp())).toMatchObject({ id: 'pw-1' })
  })

  it('stops a sixth attempt from one IP within a minute, before reading the database', async () => {
    const ip = freshIp()
    const emails = ['host@example.com', 'second@example.com', 'third@example.com', 'nobody@example.com', 'other@example.com']
    for (const email of emails) {
      expect(await errorOf(authorize(email, 'wrong-password', ip))).toBe(GENERIC)
    }
    const from = vi.spyOn(db.current, 'from')

    expect(await errorOf(authorize('host@example.com', PASSWORD, ip))).toBe(TOO_MANY)
    expect(from).not.toHaveBeenCalled()
    expect(await authorize('host@example.com', PASSWORD, freshIp())).toMatchObject({ id: 'pw-1' })
  })

  it('stops an eleventh attempt on one email within 15 minutes, from any IP', async () => {
    for (let i = 0; i < 10; i++) {
      expect(await errorOf(authorize('targeted@example.com', 'wrong-password', freshIp()))).toBe(GENERIC)
    }

    expect(await errorOf(authorize('TARGETED@example.com', PASSWORD, freshIp()))).toBe(TOO_MANY)
    expect(await authorize('third@example.com', PASSWORD, freshIp())).toMatchObject({ id: 'pw-3' })
  })
})
