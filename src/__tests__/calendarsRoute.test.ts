import { describe, it, expect, vi, beforeEach } from 'vitest'

const storedRow = {
  id: 'cal-1',
  user_id: 'user-1',
  provider: 'google',
  provider_account_id: 'google-123',
  account_email: 'host@example.com',
  access_token: 'stored-access-token',
  refresh_token: 'stored-refresh-token',
  expires_at: 1700000000,
  scope: 'calendar',
  calendar_id: 'primary',
  calendar_name: 'Primary Calendar',
  is_primary: true,
  include_in_availability: true,
  write_to_calendar: true,
  disconnected_at: null,
  last_error: null,
  last_refresh_at: '2026-09-14T00:00:00Z',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const selectCalls: Array<string | undefined> = []

// Returns only the requested columns, the way the database does.
function pickColumns(columns: string | undefined) {
  if (!columns || columns.trim() === '*') return { ...storedRow }
  const picked: Record<string, unknown> = {}
  for (const column of columns.split(',').map((c) => c.trim())) {
    if (column in storedRow) {
      picked[column] = storedRow[column as keyof typeof storedRow]
    }
  }
  return picked
}

function createQuery() {
  let row: Record<string, unknown> = { ...storedRow }
  const query = {
    select(columns?: string) {
      selectCalls.push(columns)
      row = pickColumns(columns)
      return query
    },
    upsert: () => query,
    update: () => query,
    eq: () => query,
    order: () => Promise.resolve({ data: [row], error: null }),
    single: () => Promise.resolve({ data: row, error: null }),
  }
  return query
}

vi.mock('@/lib/supabase/server', () => ({
  supabaseAdmin: { from: () => createQuery() },
}))

vi.mock('@/lib/auth', () => ({ authOptions: {} }))

vi.mock('next-auth/jwt', () => ({
  getToken: vi.fn().mockResolvedValue({
    accessToken: 'session-access-token',
    refreshToken: 'session-refresh-token',
  }),
}))

vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}))

import { getServerSession } from 'next-auth'
import { NextRequest } from 'next/server'
import { GET, POST, PATCH } from '@/app/api/calendars/route'

const mockGetServerSession = vi.mocked(getServerSession)

const FORBIDDEN_KEY = /token|secret|refresh/i

function findForbiddenKeys(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findForbiddenKeys(item, `${path}[${index}]`))
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => {
      const childPath = path ? `${path}.${key}` : key
      const own = FORBIDDEN_KEY.test(key) ? [childPath] : []
      return [...own, ...findForbiddenKeys(child, childPath)]
    })
  }
  return []
}

function listRequest() {
  return new NextRequest('http://localhost/api/calendars')
}

function jsonRequest(method: string, body: unknown) {
  return new NextRequest('http://localhost/api/calendars', {
    method,
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('/api/calendars response shape', () => {
  beforeEach(() => {
    selectCalls.length = 0
    mockGetServerSession.mockResolvedValue({
      user: { id: 'user-1', email: 'host@example.com' },
    })
  })

  it('lists a connected account without any token field', async () => {
    const res = await GET(listRequest())
    const body = await res.json()

    expect(body.accounts).toHaveLength(1)
    expect(findForbiddenKeys(body)).toEqual([])
    expect(JSON.stringify(body)).not.toContain('stored-access-token')
    expect(JSON.stringify(body)).not.toContain('stored-refresh-token')
  })

  it('still returns what the calendars page reads', async () => {
    const res = await GET(listRequest())
    const { accounts } = await res.json()

    expect(accounts[0]).toMatchObject({
      id: 'cal-1',
      provider: 'google',
      account_email: 'host@example.com',
      calendar_id: 'primary',
      calendar_name: 'Primary Calendar',
      is_primary: true,
      include_in_availability: true,
      write_to_calendar: true,
      disconnected_at: null,
      last_error: null,
    })
  })

  it('never asks the database for every column', async () => {
    await GET(listRequest())
    await POST(jsonRequest('POST', { calendarId: 'work', calendarName: 'Work' }))
    await PATCH(jsonRequest('PATCH', { calendarId: 'primary', includeInAvailability: false }))

    expect(selectCalls.length).toBeGreaterThanOrEqual(3)
    for (const columns of selectCalls) {
      expect(columns).toBeTruthy()
      expect(columns).not.toContain('*')
      expect(columns).not.toMatch(FORBIDDEN_KEY)
    }
  })

  it('returns no token field after adding or updating a calendar', async () => {
    const added = await POST(jsonRequest('POST', { calendarId: 'work', calendarName: 'Work' }))
    const updated = await PATCH(
      jsonRequest('PATCH', { calendarId: 'primary', includeInAvailability: false })
    )

    expect(findForbiddenKeys(await added.json())).toEqual([])
    expect(findForbiddenKeys(await updated.json())).toEqual([])
  })

  it('leaves the session token out of the fallback account', async () => {
    mockGetServerSession.mockResolvedValue({
      user: { email: 'host@example.com' },
    })

    const res = await GET(listRequest())
    const body = await res.json()

    expect(body.accounts).toHaveLength(1)
    expect(findForbiddenKeys(body)).toEqual([])
    expect(JSON.stringify(body)).not.toContain('session-access-token')
  })
})
