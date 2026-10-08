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

const OWNER = {
  id: 'owner',
  email: 'owner@example.com',
  username: 'svc',
  name: 'Test Owner',
  brand_color: 'violet',
  welcome_message: 'Hello there',
  business_name: null as string | null,
}

function post(branding: Record<string, unknown>) {
  return POST(
    new NextRequest('http://localhost:3000/api/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ section: 'branding', branding }),
    })
  )
}

function owner() {
  return db.current.rows('users').find((row) => row.id === 'owner')!
}

describe('/api/settings branding', () => {
  beforeEach(() => {
    db.current = new FakeSupabase({ users: [{ ...OWNER }] })
    getServerSession.mockReset()
    getServerSession.mockResolvedValue({ user: { id: 'owner', email: 'owner@example.com' } })
  })

  it('returns business_name as null when unset and the name when set', async () => {
    let json = await (await GET()).json()
    expect(json.settings.business_name).toBeNull()

    owner().business_name = 'Example Studio'
    json = await (await GET()).json()
    expect(json.settings.business_name).toBe('Example Studio')
    expect(json.settings.brand_color).toBe('violet')
    expect(json.settings.welcome_message).toBe('Hello there')
  })

  it('stores a trimmed business name', async () => {
    const res = await post({ business_name: '  Example Studio  ' })
    expect(res.status).toBe(200)
    expect(owner().business_name).toBe('Example Studio')
  })

  it('stores null for an empty business name', async () => {
    owner().business_name = 'Example Studio'
    const res = await post({ business_name: '   ' })
    expect(res.status).toBe(200)
    expect(owner().business_name).toBeNull()
  })

  it('rejects a business name over 80 characters and changes nothing', async () => {
    const res = await post({ business_name: 'x'.repeat(81), brand_color: 'blue' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Business name must be 80 characters or fewer')
    expect(owner().business_name).toBeNull()
    expect(owner().brand_color).toBe('violet')
  })

  it('accepts exactly 80 characters', async () => {
    const res = await post({ business_name: 'x'.repeat(80) })
    expect(res.status).toBe(200)
    expect(owner().business_name).toBe('x'.repeat(80))
  })

  it('still saves the brand color and welcome message, and leaves the business name alone when not sent', async () => {
    owner().business_name = 'Example Studio'
    const res = await post({ brand_color: 'emerald', welcome_message: 'Pick a time' })
    expect(res.status).toBe(200)
    expect(owner()).toMatchObject({ brand_color: 'emerald', welcome_message: 'Pick a time', business_name: 'Example Studio' })
  })

  it('refuses a visitor who is not signed in', async () => {
    getServerSession.mockResolvedValue(null)
    expect((await post({ business_name: 'Example Studio' })).status).toBe(401)
    expect(owner().business_name).toBeNull()
  })
})
