import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, getServerSession, generateLinkCode } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  getServerSession: vi.fn(),
  generateLinkCode: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/lib/turnstile', () => ({ verifyTurnstile: vi.fn() }))
vi.mock('@/lib/links/code', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/links/code')>()),
  generateLinkCode,
}))

import { NextRequest } from 'next/server'
import { GET, POST } from '@/app/api/links/route'
import { PATCH, DELETE } from '@/app/api/links/[id]/route'
import { GET as QR } from '@/app/api/links/[id]/qr/route'

const OWNER = { user: { id: 'owner', email: 'owner@example.com' } }
const OWN_SERVICE = '11111111-1111-4111-8111-111111111111'
const OTHER_SERVICE = '22222222-2222-4222-8222-222222222222'

function request(method: string, body?: unknown, url = 'http://localhost:3000/api/links') {
  return new NextRequest(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const params = (id: string) => ({ params: Promise.resolve({ id }) })

const CODES = ['frst2345', 'scnd2345', 'thrd2345', 'frth2345', 'ffth2345']

describe('short links API', () => {
  let codeCounter = 0

  beforeEach(() => {
    getServerSession.mockReset()
    getServerSession.mockResolvedValue(OWNER)
    codeCounter = 0
    generateLinkCode.mockReset()
    generateLinkCode.mockImplementation(() => CODES[codeCounter++])
    db.current = new FakeSupabase({
      event_types: [
        { id: OWN_SERVICE, user_id: 'owner', name: 'Test paid service', slug: 'test-paid-service' },
        { id: OTHER_SERVICE, user_id: 'someone-else', name: 'Not yours', slug: 'not-yours' },
      ],
      short_links: [
        { id: 'theirs', user_id: 'someone-else', code: 'them2345', label: 'Theirs', event_type_id: null, is_active: true, created_at: '2026-10-01T00:00:00.000Z' },
      ],
    })
  })

  it('creates a link for a service and lists it with zero counts and its short URL', async () => {
    const res = await POST(request('POST', { label: '  Market table  ', event_type_id: OWN_SERVICE }))
    expect(res.status).toBe(200)
    const { link } = await res.json()
    expect(link).toMatchObject({ label: 'Market table', event_type_id: OWN_SERVICE, is_active: true })
    expect(link.short_url).toMatch(/\/l\/frst2345$/)

    const stored = db.current.rows('short_links').find((row) => row.id === link.id)
    expect(stored).toMatchObject({ user_id: 'owner', code: 'frst2345', label: 'Market table' })

    const list = await (await GET()).json()
    expect(list.links).toHaveLength(1)
    expect(list.links[0]).toMatchObject({
      code: 'frst2345',
      event_types: { name: 'Test paid service', slug: 'test-paid-service' },
      stats: { opens: 0, hits: 0, intakeStarts: 0, bookings: 0, inquiries: 0 },
    })
  })

  it('creates a link that opens the questions when no service is chosen', async () => {
    const res = await POST(request('POST', { label: 'Flyer', event_type_id: '' }))
    expect(res.status).toBe(200)
    expect((await res.json()).link.event_type_id).toBeNull()
  })

  it.each([
    ['an empty label', { label: '   ' }],
    ['a label over 80 characters', { label: 'x'.repeat(81) }],
    ["another owner's service", { label: 'Card', event_type_id: OTHER_SERVICE }],
    ['a service id that is not an id', { label: 'Card', event_type_id: 'nope' }],
  ])('rejects %s', async (_label, body) => {
    const res = await POST(request('POST', body))
    expect(res.status).toBe(400)
    expect(db.current.rows('short_links')).toHaveLength(1)
  })

  it('tries a new code once when the first one is already taken', async () => {
    db.current.failNext('short_links', 'insert', '23505')
    const res = await POST(request('POST', { label: 'Card' }))
    expect(res.status).toBe(200)
    expect(generateLinkCode).toHaveBeenCalledTimes(2)
    expect((await res.json()).link.code).toBe('scnd2345')
    expect(db.current.rows('short_links')).toHaveLength(2)
  })

  it('gives up after four taken codes', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (let i = 0; i < 4; i++) db.current.failNext('short_links', 'insert', '23505')
    const res = await POST(request('POST', { label: 'Card' }))
    expect(res.status).toBe(500)
    expect(generateLinkCode).toHaveBeenCalledTimes(4)
    errorLog.mockRestore()
  })

  it('does not retry an error that is not a taken code', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    db.current.failNext('short_links', 'insert')
    const res = await POST(request('POST', { label: 'Card' }))
    expect(res.status).toBe(500)
    expect(generateLinkCode).toHaveBeenCalledTimes(1)
    errorLog.mockRestore()
  })

  it('renames, turns off and deletes its own link', async () => {
    const { link } = await (await POST(request('POST', { label: 'Card' }))).json()

    const renamed = await PATCH(request('PATCH', { label: 'Spring card', is_active: false }), params(link.id))
    expect(renamed.status).toBe(200)
    expect(db.current.rows('short_links').find((row) => row.id === link.id)).toMatchObject({
      label: 'Spring card',
      is_active: false,
    })

    expect((await PATCH(request('PATCH', { is_active: 'no' }), params(link.id))).status).toBe(400)
    expect((await PATCH(request('PATCH', { label: '' }), params(link.id))).status).toBe(400)
    expect((await PATCH(request('PATCH', {}), params(link.id))).status).toBe(400)

    const deleted = await DELETE(request('DELETE'), params(link.id))
    expect(deleted.status).toBe(200)
    expect(db.current.rows('short_links').find((row) => row.id === link.id)).toBeUndefined()
  })

  it("leaves another owner's link alone", async () => {
    expect((await PATCH(request('PATCH', { is_active: false }), params('theirs'))).status).toBe(404)
    expect((await DELETE(request('DELETE'), params('theirs'))).status).toBe(404)
    expect((await QR(request('GET'), params('theirs'))).status).toBe(404)
    expect(db.current.rows('short_links').find((row) => row.id === 'theirs')).toMatchObject({ is_active: true })
  })

  it('answers 401 to every route without a session', async () => {
    getServerSession.mockResolvedValue(null)
    expect((await GET()).status).toBe(401)
    expect((await POST(request('POST', { label: 'Card' }))).status).toBe(401)
    expect((await PATCH(request('PATCH', { is_active: false }), params('theirs'))).status).toBe(401)
    expect((await DELETE(request('DELETE'), params('theirs'))).status).toBe(401)
    expect((await QR(request('GET'), params('theirs'))).status).toBe(401)
    expect(db.current.rows('short_links')).toHaveLength(1)
  })

  it('serves the QR code as a private PNG, and as a download when asked', async () => {
    const { link } = await (await POST(request('POST', { label: 'Card' }))).json()

    const shown = await QR(request('GET', undefined, `http://localhost:3000/api/links/${link.id}/qr`), params(link.id))
    expect(shown.status).toBe(200)
    expect(shown.headers.get('content-type')).toBe('image/png')
    expect(shown.headers.get('cache-control')).toContain('private')
    expect(shown.headers.get('content-disposition')).toBeNull()
    const bytes = new Uint8Array(await shown.arrayBuffer())
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])

    const downloaded = await QR(
      request('GET', undefined, `http://localhost:3000/api/links/${link.id}/qr?download=1`),
      params(link.id)
    )
    expect(downloaded.headers.get('content-disposition')).toBe(`attachment; filename="meetwith-${link.code}.png"`)
  })

  it('answers 500 with an error when the links table cannot be read', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    db.current = {
      asClient: () => ({
        from: () => ({
          select: () => ({ eq: () => ({ order: async () => ({ data: null, error: { code: '42P01', message: 'missing' } }) }) }),
        }),
      }),
    } as unknown as FakeSupabase
    const res = await GET()
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Your links could not be loaded')
    errorLog.mockRestore()
  })
})
