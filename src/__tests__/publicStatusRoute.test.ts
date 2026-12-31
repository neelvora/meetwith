import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, getFreeBusy } = vi.hoisted(() => {
  delete process.env.MEETWITH_STATUS_TOKEN
  return {
    db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
    getFreeBusy: vi.fn(),
  }
})

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/calendar/googleClient', () => ({ getFreeBusy }))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/public/status/[username]/route'

const CALENDAR = { id: 'cal', user_id: 'sharer', provider: 'google', calendar_id: 'primary', include_in_availability: true }

function seed(users: Record<string, unknown>[]) {
  db.current = new FakeSupabase({
    users,
    calendar_accounts: users.map((user) => ({ ...CALENDAR, id: `cal-${user.id}`, user_id: user.id })),
  })
}

function busyNow() {
  const now = Date.now()
  getFreeBusy.mockResolvedValue({
    calendars: {
      primary: { busy: [{ start: new Date(now - 60_000).toISOString(), end: new Date(now + 60_000).toISOString() }] },
    },
  })
}

function status(username: string) {
  return GET(new NextRequest(`http://localhost:3000/api/public/status/${username}`), {
    params: Promise.resolve({ username }),
  })
}

async function snapshot(res: Response) {
  return { status: res.status, headers: [...res.headers.entries()], body: await res.text() }
}

describe('/api/public/status/[username]', () => {
  beforeEach(() => {
    getFreeBusy.mockReset()
    getFreeBusy.mockResolvedValue({ calendars: { primary: { busy: [] } } })
  })

  it('says nothing about a user who never turned live status on', async () => {
    seed([{ id: 'quiet', username: 'quiet', show_live_status: false }])
    busyNow()
    const res = await status('quiet')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'User not found' })
    expect(getFreeBusy).not.toHaveBeenCalled()
  })

  it('answers busy and free for a user who turned it on', async () => {
    seed([{ id: 'sharer', username: 'sharer', show_live_status: true }])
    busyNow()
    let res = await status('sharer')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ available: false, username: 'sharer' })

    getFreeBusy.mockResolvedValue({ calendars: { primary: { busy: [] } } })
    res = await status('sharer')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ available: true, username: 'sharer' })
  })

  it('answers a user who turned it off exactly as it answers a username nobody has', async () => {
    seed([
      { id: 'quiet', username: 'quiet', show_live_status: false },
      { id: 'sharer', username: 'sharer', show_live_status: true },
    ])
    busyNow()
    const optedOut = await snapshot(await status('quiet'))
    const unknown = await snapshot(await status('nobody-has-this'))
    expect(optedOut).toEqual(unknown)
    expect(unknown.status).toBe(404)
  })
})
