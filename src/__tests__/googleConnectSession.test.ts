// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { getServerSession, upsertGoogleCalendarAccount } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  upsertGoogleCalendarAccount: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/supabase/server', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/calendar/storeAccount', () => ({ upsertGoogleCalendarAccount }))

import { NextRequest } from 'next/server'
import { GET as connect } from '@/app/api/calendars/google/connect/route'
import { GET as callback } from '@/app/api/calendars/google/callback/route'

const BASE = 'https://www.meetwith.dev'
const HOST = { user: { id: 'host-uuid', email: 'host@example.com' } }

function callbackRequest(params: Record<string, string>, cookie?: string) {
  const url = `${BASE}/api/calendars/google/callback?${new URLSearchParams(params)}`
  return new NextRequest(url, cookie ? { headers: { cookie } } : undefined)
}

describe('connecting another Google account', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = 'client-id'
    process.env.NEXTAUTH_URL = BASE
    getServerSession.mockReset()
    upsertGoogleCalendarAccount.mockReset()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('puts a random state in the Google URL and the same value in an httpOnly cookie', async () => {
    getServerSession.mockResolvedValue(HOST)

    const res = await connect(new NextRequest(`${BASE}/api/calendars/google/connect`))
    const { authUrl } = await res.json()
    const state = new URL(authUrl).searchParams.get('state')

    expect(state).toMatch(/^[0-9a-f]{64}$/)
    const cookie = res.cookies.get('google_oauth_state')
    expect(cookie?.value).toBe(state)
    expect(cookie?.httpOnly).toBe(true)
    expect(authUrl).not.toContain('host%40example.com')
  })

  it('refuses to start for someone who is not signed in', async () => {
    getServerSession.mockResolvedValue(null)
    const res = await connect(new NextRequest(`${BASE}/api/calendars/google/connect`))
    expect(res.status).toBe(401)
  })

  it('sends a signed-out callback to sign in without touching Google', async () => {
    getServerSession.mockResolvedValue(null)

    const res = await callback(callbackRequest({ code: 'c', state: 'abc' }, 'google_oauth_state=abc'))

    expect(res.headers.get('location')).toContain('/auth/signin')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(upsertGoogleCalendarAccount).not.toHaveBeenCalled()
  })

  it('rejects a callback this browser did not start', async () => {
    getServerSession.mockResolvedValue(HOST)
    // The old flow's state: base64 JSON naming another person's email
    const forged = Buffer.from(
      JSON.stringify({ userId: 'x', userEmail: 'victim@example.com', timestamp: Date.now() })
    ).toString('base64')

    const noCookie = await callback(callbackRequest({ code: 'c', state: forged }))
    const wrongCookie = await callback(callbackRequest({ code: 'c', state: forged }, 'google_oauth_state=other'))

    for (const res of [noCookie, wrongCookie]) {
      expect(res.headers.get('location')).toContain('error=invalid_state')
    }
    expect(fetchMock).not.toHaveBeenCalled()
    expect(upsertGoogleCalendarAccount).not.toHaveBeenCalled()
  })

  it('stores the account under the signed-in host and clears the cookie', async () => {
    getServerSession.mockResolvedValue(HOST)
    upsertGoogleCalendarAccount.mockResolvedValue({ setAsDefault: false })
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'at',
            refresh_token: 'rt',
            expires_in: 3600,
            scope: 'https://www.googleapis.com/auth/calendar.events',
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'g-1', email: 'work@example.com' }), { status: 200 }))

    const res = await callback(callbackRequest({ code: 'c', state: 'abc' }, 'google_oauth_state=abc'))

    expect(res.headers.get('location')).toContain('connected=true')
    expect(upsertGoogleCalendarAccount).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'host-uuid', accountEmail: 'work@example.com' })
    )
    expect(res.headers.get('set-cookie')).toMatch(/google_oauth_state=;/)
  })
})
