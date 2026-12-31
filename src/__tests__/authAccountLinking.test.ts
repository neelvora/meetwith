// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import bcrypt from 'bcryptjs'
import { getServerSession } from 'next-auth'
import { encode, type JWT } from 'next-auth/jwt'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, upsertGoogleCalendarAccount } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  upsertGoogleCalendarAccount: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/calendar/storeAccount', () => ({ upsertGoogleCalendarAccount }))

import { authOptions } from '@/lib/auth'

const EMAIL = 'victim@example.com'
const ATTACKER_PASSWORD = 'attacker-chosen-password'

const GOOGLE_ACCOUNT = {
  provider: 'google',
  type: 'oauth',
  providerAccountId: 'google-123',
  access_token: 'google-access',
  refresh_token: 'google-refresh',
  expires_at: 1900000000,
  scope: 'openid email profile https://www.googleapis.com/auth/calendar.events',
}

const CREDENTIALS_ACCOUNT = { provider: 'credentials', type: 'credentials', providerAccountId: 'user-1' }

function jwt(params: { token: JWT; account?: unknown; user?: unknown }) {
  return authOptions.callbacks!.jwt!(params as never)
}

function authorize(email: string, password: string) {
  const provider = authOptions.providers.find((p) => p.id === 'credentials') as unknown as {
    options: { authorize: (credentials: Record<string, string>, req: unknown) => Promise<unknown> }
  }
  return provider.options.authorize({ email, password }, { headers: {} })
}

function victimRow() {
  return db.current.rows('users').find((row) => row.email === EMAIL)!
}

// The session as a route sees it, read from a real session cookie
async function serverSession(token: JWT) {
  const cookie = await encode({ token, secret: 'test-secret' })
  const headers: Record<string, unknown> = {}
  const res = {
    getHeader: (name: string) => headers[name],
    setHeader: (name: string, value: unknown) => {
      headers[name] = value
    },
  }
  const session = await getServerSession(
    { headers: {}, cookies: { 'next-auth.session-token': cookie } } as never,
    res as never,
    authOptions
  )
  return { session, setCookie: String(headers['Set-Cookie'] ?? '') }
}

// Signs in with the password the way next-auth does and returns the session token
async function passwordSession() {
  const user = (await authorize(EMAIL, ATTACKER_PASSWORD)) as { id: string; email: string }
  return jwt({ token: { email: user.email, sub: user.id }, user, account: { ...CREDENTIALS_ACCOUNT, providerAccountId: user.id } })
}

describe('a Google sign-in on an email someone registered with a password', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({
      users: [
        {
          id: 'user-1',
          email: EMAIL,
          username: 'victim',
          password_hash: bcrypt.hashSync(ATTACKER_PASSWORD, 4),
          auth_provider: 'email',
          email_verified: false,
        },
      ],
    })
    upsertGoogleCalendarAccount.mockReset()
    vi.stubEnv('NEXTAUTH_SECRET', 'test-secret')
    vi.stubEnv('NEXTAUTH_URL', 'http://localhost:3000')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('refuses a Google account whose email Google has not verified', async () => {
    const signIn = authOptions.callbacks!.signIn!
    const unverified = await signIn({ account: GOOGLE_ACCOUNT, profile: { email: EMAIL, email_verified: false } } as never)
    const verified = await signIn({ account: GOOGLE_ACCOUNT, profile: { email: EMAIL, email_verified: true } } as never)

    expect(unverified).toBe(false)
    expect(verified).toBe(true)
  })

  it('clears the unproven password before linking, so it stops signing in', async () => {
    const token = await jwt({ token: { email: EMAIL, sub: 'google-123' }, account: GOOGLE_ACCOUNT })

    expect(token.dbUserId).toBe('user-1')
    expect(victimRow()).toMatchObject({ password_hash: null, email_verified: true, auth_provider: 'google' })
    await expect(authorize(EMAIL, ATTACKER_PASSWORD)).rejects.toThrow()
    expect(upsertGoogleCalendarAccount).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user-1' }))
  })

  it('ends a password session that was signed in before the password was cleared', async () => {
    const attackerToken = await passwordSession()
    expect(await jwt({ token: attackerToken })).toMatchObject({ dbUserId: 'user-1' })

    await jwt({ token: { email: EMAIL, sub: 'google-123' }, account: GOOGLE_ACCOUNT })

    await expect(jwt({ token: attackerToken })).rejects.toThrow()
  })

  it('stops returning that password session to the routes and clears its cookie', async () => {
    const attackerToken = await passwordSession()
    expect((await serverSession(attackerToken)).session?.user).toMatchObject({ id: 'user-1' })

    await jwt({ token: { email: EMAIL, sub: 'google-123' }, account: GOOGLE_ACCOUNT })

    const after = await serverSession(attackerToken)
    expect(after.session).toBeNull()
    expect(after.setCookie).toMatch(/next-auth\.session-token=;/)
  })

  it('also ends a password session issued before sessions were marked', async () => {
    const olderToken: JWT = { email: EMAIL, sub: 'user-1', providerAccountId: 'user-1', dbUserId: 'user-1' }
    expect(await jwt({ token: olderToken })).toMatchObject({ dbUserId: 'user-1' })

    victimRow().password_hash = null

    await expect(jwt({ token: olderToken })).rejects.toThrow()
  })

  it('keeps the password of an account whose email is already verified', async () => {
    victimRow().email_verified = true
    const hash = victimRow().password_hash

    await jwt({ token: { email: EMAIL, sub: 'google-123' }, account: GOOGLE_ACCOUNT })

    expect(victimRow().password_hash).toBe(hash)
    expect(await authorize(EMAIL, ATTACKER_PASSWORD)).toMatchObject({ id: 'user-1' })
  })

  it('does not look up the password for a Google session', async () => {
    const googleToken = await jwt({ token: { email: EMAIL, sub: 'google-123' }, account: GOOGLE_ACCOUNT })
    const from = vi.spyOn(db.current, 'from')

    expect(await jwt({ token: googleToken })).toMatchObject({ dbUserId: 'user-1' })
    expect(from).not.toHaveBeenCalled()
  })
})
