// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, listCalendars, getCalendarEvents, encryptToken } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  listCalendars: vi.fn(),
  getCalendarEvents: vi.fn(),
  encryptToken: vi.fn((value: string | null) => (value ? `encrypted:${value}` : value)),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/calendar/googleClient', () => ({ listCalendars, getCalendarEvents }))
vi.mock('@/lib/calendar/storeAccount', () => ({ upsertGoogleCalendarAccount: vi.fn() }))
vi.mock('@/lib/crypto', () => ({ encryptToken, decryptToken: (value: string) => value }))
vi.mock('next-auth', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { id: 'user-1', email: 'host@example.com' } }),
}))

import { NextRequest } from 'next/server'
import { encode } from 'next-auth/jwt'
import { authOptions } from '@/lib/auth'
import { GET as getAccounts, POST as addCalendar } from '@/app/api/calendars/route'
import { GET as getGoogleList } from '@/app/api/calendars/google/list/route'
import { GET as getEvents } from '@/app/api/calendars/events/route'

const SECRET = 'test-secret'
const TOKEN = {
  email: 'host@example.com',
  dbUserId: 'user-1',
  accessToken: 'jwt-access-token',
  refreshToken: 'jwt-refresh-token',
  expiresAt: 1900000000,
}

// A request carrying a real session cookie, so the routes decode it themselves.
async function signedIn(url: string, init: { method?: string; body?: string } = {}) {
  const cookie = await encode({ token: TOKEN, secret: SECRET })
  return new NextRequest(url, {
    ...init,
    headers: { cookie: `next-auth.session-token=${cookie}` },
  })
}

describe('Google tokens stay on the server', () => {
  beforeEach(() => {
    vi.stubEnv('NEXTAUTH_SECRET', SECRET)
    vi.stubEnv('NEXTAUTH_URL', 'http://localhost:3000')
    db.current = new FakeSupabase()
    listCalendars.mockReset().mockResolvedValue([])
    getCalendarEvents.mockReset().mockResolvedValue([])
    encryptToken.mockClear()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('leaves every token off the session the browser can read', async () => {
    const session = await authOptions.callbacks!.session!({
      session: { user: { id: '', email: 'host@example.com' }, expires: '2030-01-01T00:00:00Z' },
      token: TOKEN,
    } as never)

    expect(session).not.toHaveProperty('accessToken')
    expect(session).not.toHaveProperty('refreshToken')
    expect(session).not.toHaveProperty('expiresAt')
    expect(JSON.stringify(session)).not.toMatch(/jwt-(access|refresh)-token/)
    expect(session.user).toMatchObject({ id: 'user-1' })
  })

  it('lists the sign-in account when none is stored', async () => {
    const res = await getAccounts(await signedIn('http://localhost:3000/api/calendars'))
    const { accounts } = await res.json()

    expect(accounts).toHaveLength(1)
    expect(accounts[0].id).toBe('google-primary')
  })

  it('stores the tokens from the cookie when a calendar is added', async () => {
    const res = await addCalendar(
      await signedIn('http://localhost:3000/api/calendars', {
        method: 'POST',
        body: JSON.stringify({ calendarId: 'work' }),
      })
    )

    expect(res.status).toBe(200)
    expect(db.current.rows('calendar_accounts')[0]).toMatchObject({
      access_token: 'encrypted:jwt-access-token',
      refresh_token: 'encrypted:jwt-refresh-token',
      expires_at: 1900000000,
    })
  })

  it('lists Google calendars with the token from the cookie', async () => {
    const res = await getGoogleList(
      await signedIn('http://localhost:3000/api/calendars/google/list')
    )

    expect(res.status).toBe(200)
    expect(listCalendars).toHaveBeenCalledWith(
      expect.objectContaining({ access_token: 'jwt-access-token' })
    )
  })

  it('refuses to list Google calendars without a token', async () => {
    const res = await getGoogleList(
      new NextRequest('http://localhost:3000/api/calendars/google/list')
    )

    expect(res.status).toBe(401)
    expect(listCalendars).not.toHaveBeenCalled()
  })

  it('reads events with the token from the cookie', async () => {
    const res = await getEvents(
      await signedIn(
        'http://localhost:3000/api/calendars/events?start=2030-03-04&end=2030-03-11'
      )
    )

    expect(res.status).toBe(200)
    expect(getCalendarEvents).toHaveBeenCalledWith(
      expect.objectContaining({ access_token: 'jwt-access-token' }),
      'primary',
      expect.any(Date),
      expect.any(Date)
    )
  })
})
