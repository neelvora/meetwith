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
import { PATCH } from '@/app/api/inquiries/[id]/route'

const OWNER = { user: { id: 'owner', email: 'owner@example.com' } }

function patch(id: string, body: unknown) {
  return PATCH(
    new NextRequest(`http://localhost:3000/api/inquiries/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  )
}

describe('PATCH /api/inquiries/[id]', () => {
  beforeEach(() => {
    getServerSession.mockReset()
    getServerSession.mockResolvedValue(OWNER)
    db.current = new FakeSupabase({
      inquiries: [
        { id: 'mine', user_id: 'owner', name: 'Pat', contact_preference: 'email', email: 'pat@example.com', status: 'new' },
        { id: 'theirs', user_id: 'someone-else', name: 'Sam', contact_preference: 'text', phone: '5551234567', status: 'new' },
      ],
    })
  })

  const statusOf = (id: string) => db.current.rows('inquiries').find((r) => r.id === id)?.status

  it('moves an inquiry from new to contacted to closed', async () => {
    const contacted = await patch('mine', { status: 'contacted' })
    expect(contacted.status).toBe(200)
    expect((await contacted.json()).inquiry).toMatchObject({ id: 'mine', status: 'contacted' })
    expect(statusOf('mine')).toBe('contacted')

    expect((await patch('mine', { status: 'closed' })).status).toBe(200)
    expect(statusOf('mine')).toBe('closed')

    expect((await patch('mine', { status: 'new' })).status).toBe(200)
    expect(statusOf('mine')).toBe('new')
  })

  it("answers 404 for another owner's inquiry and leaves it alone", async () => {
    const res = await patch('theirs', { status: 'closed' })
    expect(res.status).toBe(404)
    expect(statusOf('theirs')).toBe('new')
  })

  it('answers 400 for a status that is not new, contacted or closed', async () => {
    const res = await patch('mine', { status: 'archived' })
    expect(res.status).toBe(400)
    expect(statusOf('mine')).toBe('new')
  })

  it('answers 401 without a session', async () => {
    getServerSession.mockResolvedValue(null)
    const res = await patch('mine', { status: 'closed' })
    expect(res.status).toBe(401)
    expect(statusOf('mine')).toBe('new')
  })
})
