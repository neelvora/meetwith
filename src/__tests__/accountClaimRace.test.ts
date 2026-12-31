// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import bcrypt from 'bcryptjs'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, upsertGoogleCalendarAccount } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  upsertGoogleCalendarAccount: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ get supabaseAdmin() { return db.current.asClient() } }))
vi.mock('@/lib/calendar/storeAccount', () => ({ upsertGoogleCalendarAccount }))

import { authOptions } from '@/lib/auth'

const EMAIL = 'victim@example.com'
const jwt = authOptions.callbacks!.jwt!

function claim() {
  return jwt({
    token: { email: EMAIL, name: 'V', sub: 'google-sub-victim' },
    account: { provider: 'google', type: 'oauth', providerAccountId: 'google-sub-victim', access_token: 'a', refresh_token: 'r', expires_at: 1900000000, scope: 'openid email profile' },
    user: { id: 'google-sub-victim', email: EMAIL },
  } as never)
}
function holderSessionCheck() {
  return jwt({ token: { email: EMAIL, dbUserId: 'user-1', signInProvider: 'credentials' } } as never)
}

function seed(user: Record<string, unknown>) {
  db.current = new FakeSupabase({
    users: [{ id: 'user-1', email: EMAIL, username: 'victim', stripe_account_id: 'acct_X', stripe_account_status: 'active', stripe_onboarding_completed: true, ...user }],
    webhooks: [{ id: 'wh-1', user_id: 'user-1', url: 'https://holder.example/hook', is_active: true }],
    event_types: [{ id: 'svc-phone', user_id: 'user-1', location_type: 'phone', location_value: '+1 555 0100', is_active: true }],
    calendar_accounts: [],
  })
}

describe('claim with the holder\'s sessions ended first', () => {
  beforeEach(() => { upsertGoogleCalendarAccount.mockReset(); vi.stubEnv('NEXTAUTH_SECRET', 'test-secret') })
  afterEach(() => vi.unstubAllEnvs())

  it('a re-enable sent during the switch-off is refused, because the session has already ended', async () => {
    seed({ password_hash: bcrypt.hashSync('pw', 4), auth_provider: 'email', email_verified: false })
    const fake = db.current
    const originalFrom = fake.from.bind(fake)
    let fired = false
    let holderWrote = false
    fake.from = ((table: string) => {
      const query = originalFrom(table)
      if (table === 'calendar_accounts' && !fired) {
        fired = true
        const run = query.then.bind(query)
        ;(query as unknown as { then: unknown }).then = async (ok: never, bad: never) => {
          try {
            await holderSessionCheck()
            fake.rows('event_types')[0].is_active = true
            fake.rows('webhooks')[0].is_active = true
            holderWrote = true
          } catch { /* the route answers 401 */ }
          return run(ok, bad)
        }
      }
      return query
    }) as typeof fake.from

    await claim()
    expect(fired).toBe(true)
    expect(holderWrote).toBe(false)
    expect(fake.rows('event_types')[0].is_active).toBe(false)
    expect(fake.rows('webhooks')[0].is_active).toBe(false)
    expect(fake.rows('users')[0]).toMatchObject({ password_hash: null, email_verified: true, auth_provider: 'google', stripe_account_id: null })
  })

  it('a switch-off that fails is retried on the next Google sign-in, and the password stays dead in between', async () => {
    seed({ password_hash: bcrypt.hashSync('pw', 4), auth_provider: 'email', email_verified: false })
    db.current.failNext('event_types', 'update')
    await expect(claim()).rejects.toThrow('Could not link this Google account')
    expect(db.current.rows('users')[0]).toMatchObject({ password_hash: null, email_verified: false, auth_provider: 'email', stripe_account_id: 'acct_X' })
    await expect(holderSessionCheck()).rejects.toThrow()

    await claim()
    expect(db.current.rows('event_types')[0].is_active).toBe(false)
    expect(db.current.rows('users')[0]).toMatchObject({ email_verified: true, auth_provider: 'google', stripe_account_id: null })
  })

  it('an older Google account that was never marked verified is left alone', async () => {
    seed({ password_hash: null, auth_provider: 'google', email_verified: false })
    await claim()
    expect(db.current.rows('users')[0]).toMatchObject({ stripe_account_id: 'acct_X', email_verified: false })
    expect(db.current.rows('event_types')[0].is_active).toBe(true)
  })
})
