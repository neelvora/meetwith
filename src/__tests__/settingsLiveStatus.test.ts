import { describe, it, expect, vi, beforeEach } from 'vitest'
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
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession }))

import { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/settings/route'

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest('http://localhost:3000/api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  )
}

function user(id: string) {
  return db.current.rows('users').find((row) => row.id === id)!
}

describe('/api/settings live status', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({
      users: [
        { id: 'owner', email: 'owner@example.com', username: 'owner', name: 'Owner', show_live_status: false },
        { id: 'other', email: 'other@example.com', username: 'other', name: 'Other', show_live_status: false },
      ],
    })
    getServerSession.mockReset()
    getServerSession.mockResolvedValue({ user: { id: 'owner', email: 'owner@example.com' } })
  })

  it('reads the setting as off by default and on once saved', async () => {
    expect((await (await GET()).json()).settings.show_live_status).toBe(false)

    const res = await post({ section: 'profile', profile: { show_live_status: true } })
    expect(res.status).toBe(200)
    expect(user('owner').show_live_status).toBe(true)
    expect((await (await GET()).json()).settings.show_live_status).toBe(true)

    await post({ section: 'profile', profile: { show_live_status: false } })
    expect(user('owner').show_live_status).toBe(false)
  })

  it('changes only the signed-in user, whatever the body names', async () => {
    const res = await post({
      section: 'profile',
      user_id: 'other',
      id: 'other',
      profile: { show_live_status: true, id: 'other', user_id: 'other', username: 'owner' },
    })
    expect(res.status).toBe(200)
    expect(user('owner').show_live_status).toBe(true)
    expect(user('other').show_live_status).toBe(false)
    expect(user('other').username).toBe('other')
  })

  it('refuses a visitor who is not signed in and changes nothing', async () => {
    getServerSession.mockResolvedValue(null)
    const res = await post({ section: 'profile', profile: { show_live_status: true } })
    expect(res.status).toBe(401)
    expect(user('owner').show_live_status).toBe(false)
    expect(user('other').show_live_status).toBe(false)
  })

  it('rejects anything but on or off and changes nothing', async () => {
    const res = await post({ section: 'profile', profile: { name: 'New Name', show_live_status: 'yes' } })
    expect(res.status).toBe(400)
    expect(user('owner').show_live_status).toBe(false)
    expect(user('owner').name).toBe('Owner')
  })

  it('leaves the setting alone when a profile save does not send it', async () => {
    user('owner').show_live_status = true
    const res = await post({ section: 'profile', profile: { name: 'New Name', username: 'owner' } })
    expect(res.status).toBe(200)
    expect(user('owner')).toMatchObject({ name: 'New Name', show_live_status: true })
  })
})
