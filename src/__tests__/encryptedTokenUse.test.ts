// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { updates } = vi.hoisted(() => ({ updates: [] as Record<string, unknown>[] }))

// Rows come back the way the database stores them: tokens still encrypted.
vi.mock('@/lib/supabase/server', () => {
  const chain = (payload: Record<string, unknown>) => {
    const self: Record<string, unknown> = {}
    const ret = () => self
    Object.assign(self, {
      eq: ret,
      is: ret,
      select: () => Object.assign(Promise.resolve({ data: [], error: null }), self),
      single: () => Promise.resolve({ data: { id: 'acct-1', ...payload }, error: null }),
    })
    return self
  }
  return {
    supabaseAdmin: {
      from: () => ({
        update: (payload: Record<string, unknown>) => {
          updates.push(payload)
          return chain(payload)
        },
      }),
    },
  }
})
vi.mock('@/lib/email/send', () => ({ sendMail: vi.fn() }))

import { encryptToken } from '@/lib/crypto'
import { getValidAccessToken, refreshAccessToken } from '@/lib/calendar/storeAccount'
import { getFreeBusy } from '@/lib/calendar/googleClient'
import type { CalendarAccount } from '@/types'

const TEST_KEY = Buffer.alloc(32, 7).toString('base64')
const now = () => Math.floor(Date.now() / 1000)

function storedAccount(overrides: Partial<CalendarAccount> = {}): CalendarAccount {
  return {
    id: 'acct-1',
    user_id: 'user-1',
    provider: 'google',
    calendar_id: 'primary',
    include_in_availability: true,
    access_token: encryptToken('plain-access'),
    refresh_token: encryptToken('plain-refresh'),
    expires_at: now() + 3600,
    ...overrides,
  } as CalendarAccount
}

describe('tokens read straight from the database', () => {
  const previous = process.env.ENCRYPTION_KEY
  const fetchMock = vi.fn()

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_KEY
    updates.length = 0
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    if (previous === undefined) delete process.env.ENCRYPTION_KEY
    else process.env.ENCRYPTION_KEY = previous
  })

  it('are stored encrypted in these fixtures', () => {
    const account = storedAccount()
    expect(account.access_token).toMatch(/^enc:v1:/)
    expect(account.refresh_token).toMatch(/^enc:v1:/)
  })

  it('give Google the plain access token when it has not expired', async () => {
    await expect(getValidAccessToken(storedAccount())).resolves.toBe('plain-access')
  })

  it('send Google the plain refresh token when refreshing', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: 'new-access', expires_in: 3600 }), { status: 200 })
    )

    const refreshed = await refreshAccessToken(storedAccount({ expires_at: now() - 10 }))

    const body = fetchMock.mock.calls[0][1].body as URLSearchParams
    expect(body.get('refresh_token')).toBe('plain-refresh')
    expect(refreshed?.access_token).toBe('new-access')
    expect(updates[0].access_token).toMatch(/^enc:v1:/)
    expect(updates[0]).not.toHaveProperty('disconnected_at', expect.any(String))
  })

  it('call Google with the plain token for free/busy, without a refresh', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ calendars: { primary: { busy: [] } } }), { status: 200 })
    )

    const result = await getFreeBusy(storedAccount(), ['primary'], new Date(), new Date(Date.now() + 3600_000))

    expect(result?.calendars).toBeDefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer plain-access')
    expect(updates).toHaveLength(0)
  })

  it('still work for rows saved before encryption was turned on', async () => {
    const legacy = storedAccount({ access_token: 'legacy-access', refresh_token: 'legacy-refresh' })
    await expect(getValidAccessToken(legacy)).resolves.toBe('legacy-access')
  })
})
