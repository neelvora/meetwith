// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import bcrypt from 'bcryptjs'
import type { JWT } from 'next-auth/jwt'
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
const GOOGLE_ACCOUNT = {
  provider: 'google',
  type: 'oauth',
  providerAccountId: 'google-sub-victim',
  access_token: 'google-access',
  refresh_token: 'google-refresh',
  expires_at: 1900000000,
  scope: 'openid email profile https://www.googleapis.com/auth/calendar.events',
}

function claim() {
  return authOptions.callbacks!.jwt!({
    token: { email: EMAIL, name: 'V', sub: 'google-sub-victim' },
    account: GOOGLE_ACCOUNT,
    user: { id: 'google-sub-victim', email: EMAIL },
  } as never)
}

function calendar(id: string) {
  return db.current.rows('calendar_accounts').find((row) => row.id === id)
}

describe('a Google sign-in claiming an account someone registered with a password', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({
      users: [{
        id: 'user-1', email: EMAIL, username: 'victim',
        password_hash: bcrypt.hashSync('attacker-pw', 4), auth_provider: 'email', email_verified: false,
        stripe_account_id: 'acct_ATTACKER', stripe_account_status: 'active', stripe_onboarding_completed: true,
      }],
      webhooks: [],
      event_types: [
        { id: 'svc-meet', user_id: 'user-1', location_type: 'google_meet', location_value: null, is_active: true },
        { id: 'svc-phone', user_id: 'user-1', location_type: 'phone', location_value: '+1 555 0100', is_active: true },
        { id: 'svc-in-person', user_id: 'user-1', location_type: 'in_person', location_value: '1 Main St', is_active: true },
        { id: 'svc-custom', user_id: 'user-1', location_type: 'custom', location_value: 'https://attacker.example/join', is_active: true },
        { id: 'svc-other-user', user_id: 'user-2', location_type: 'phone', location_value: '+1 555 0199', is_active: true },
      ],
      calendar_accounts: [
        // An Outlook account can report any address as its email
        { id: 'cal-outlook-same-email', user_id: 'user-1', provider: 'outlook', provider_account_id: 'entra-object-id', account_email: EMAIL, write_to_calendar: true, include_in_availability: true },
        // A different Google identity that carries the same email text
        { id: 'cal-google-other-sub', user_id: 'user-1', provider: 'google', provider_account_id: 'some-other-sub', account_email: EMAIL, write_to_calendar: false, include_in_availability: true },
        // The Google account that is signing in now
        { id: 'cal-google-signed-in', user_id: 'user-1', provider: 'google', provider_account_id: 'google-sub-victim', account_email: EMAIL, write_to_calendar: false, include_in_availability: true },
        { id: 'cal-other-user', user_id: 'user-2', provider: 'outlook', provider_account_id: 'theirs', account_email: 'them@example.org', write_to_calendar: true, include_in_availability: true },
      ],
    })
    upsertGoogleCalendarAccount.mockReset()
    vi.stubEnv('NEXTAUTH_SECRET', 'test-secret')
  })

  afterEach(() => vi.unstubAllEnvs())

  it('disconnects the Stripe payout account the password holder connected', async () => {
    await claim()

    expect(db.current.rows('users')[0]).toMatchObject({
      password_hash: null,
      stripe_account_id: null,
      stripe_account_status: null,
      stripe_onboarding_completed: false,
    })
  })

  it('switches off only that account\'s services that send visitors to a number, address or link', async () => {
    await claim()

    const active = Object.fromEntries(db.current.rows('event_types').map((row) => [row.id, row.is_active]))
    expect(active).toEqual({
      'svc-meet': true,
      'svc-phone': false,
      'svc-in-person': false,
      'svc-custom': false,
      'svc-other-user': true,
    })
  })

  it('keeps on only the calendar of the Google account that signed in, not any row with the same email', async () => {
    await claim()

    expect(calendar('cal-outlook-same-email')).toMatchObject({ write_to_calendar: false, include_in_availability: false })
    expect(calendar('cal-google-other-sub')).toMatchObject({ write_to_calendar: false, include_in_availability: false })
    expect(calendar('cal-google-signed-in')).toMatchObject({ include_in_availability: true })
    expect(calendar('cal-other-user')).toMatchObject({ write_to_calendar: true, include_in_availability: true })
  })
})
