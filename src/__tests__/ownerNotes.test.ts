import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Session } from 'next-auth'

const { mockInsert, mockFrom } = vi.hoisted(() => {
  const mockInsert = vi.fn()
  const mockFrom = vi.fn(() => ({ insert: mockInsert }))
  return { mockInsert, mockFrom }
})

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/supabase/server', () => ({ supabaseAdmin: { from: mockFrom } }))

import { getServerSession } from 'next-auth'
import { POST, MAX_NOTE_LENGTH } from '@/app/api/owner-notes/route'
import { isOwner, OWNER_EMAIL } from '@/lib/ownerAuth'

const mockGetServerSession = vi.mocked(getServerSession)

function sessionFor(email: string): Session {
  return {
    user: { id: 'user-1', email, name: 'Someone' },
    expires: '2099-01-01T00:00:00.000Z',
  } as Session
}

function postRequest(body: unknown) {
  return new Request('http://localhost:3000/api/owner-notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('isOwner', () => {
  it('accepts the owner address', () => {
    expect(isOwner(sessionFor(OWNER_EMAIL))).toBe(true)
  })

  it('accepts the owner address in any casing', () => {
    expect(isOwner(sessionFor(OWNER_EMAIL.toUpperCase()))).toBe(true)
  })

  it('rejects every other address', () => {
    expect(isOwner(sessionFor('someone@example.com'))).toBe(false)
  })

  it('rejects a lookalike address', () => {
    expect(isOwner(sessionFor(`${OWNER_EMAIL}.evil.example`))).toBe(false)
  })

  it('rejects no session', () => {
    expect(isOwner(null)).toBe(false)
  })
})

describe('POST /api/owner-notes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockInsert.mockResolvedValue({ error: null })
  })

  it('returns 401 with no session', async () => {
    mockGetServerSession.mockResolvedValue(null)

    const response = await POST(postRequest({ note: 'hello' }))

    expect(response.status).toBe(401)
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('returns 403 for a signed-in non-owner', async () => {
    mockGetServerSession.mockResolvedValue(sessionFor('someone@example.com'))

    const response = await POST(postRequest({ note: 'hello' }))

    expect(response.status).toBe(403)
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('checks the session before it reads the body, so a malformed non-owner post is still 403', async () => {
    mockGetServerSession.mockResolvedValue(sessionFor('someone@example.com'))

    const response = await POST(
      new Request('http://localhost:3000/api/owner-notes', {
        method: 'POST',
        body: 'not json',
      })
    )

    expect(response.status).toBe(403)
  })

  it('stores the note for the owner', async () => {
    mockGetServerSession.mockResolvedValue(sessionFor(OWNER_EMAIL))

    const response = await POST(
      postRequest({
        note: '  slots page feels slow  ',
        route: '/dashboard/availability',
        context: { viewport: { w: 1280, h: 800 } },
      })
    )

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ success: true })
    expect(mockFrom).toHaveBeenCalledWith('owner_notes')
    expect(mockInsert).toHaveBeenCalledWith({
      owner_email: OWNER_EMAIL,
      route: '/dashboard/availability',
      note: 'slots page feels slow',
      context: { viewport: { w: 1280, h: 800 } },
    })
  })

  it('stores the address from the session rather than the constant', async () => {
    mockGetServerSession.mockResolvedValue(sessionFor(OWNER_EMAIL.toUpperCase()))

    await POST(postRequest({ note: 'hello' }))

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({ owner_email: OWNER_EMAIL.toUpperCase() })
    )
  })

  it('accepts a note with no route or context', async () => {
    mockGetServerSession.mockResolvedValue(sessionFor(OWNER_EMAIL))

    const response = await POST(postRequest({ note: 'hello' }))

    expect(response.status).toBe(200)
    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({ route: null, context: null })
    )
  })

  it('rejects an empty note', async () => {
    mockGetServerSession.mockResolvedValue(sessionFor(OWNER_EMAIL))

    const response = await POST(postRequest({ note: '   ' }))

    expect(response.status).toBe(400)
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('rejects a non-string note', async () => {
    mockGetServerSession.mockResolvedValue(sessionFor(OWNER_EMAIL))

    const response = await POST(postRequest({ note: { toString: 'nope' } }))

    expect(response.status).toBe(400)
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('accepts a note exactly at the cap', async () => {
    mockGetServerSession.mockResolvedValue(sessionFor(OWNER_EMAIL))

    const response = await POST(postRequest({ note: 'a'.repeat(MAX_NOTE_LENGTH) }))

    expect(response.status).toBe(200)
  })

  it('rejects a note over the cap', async () => {
    mockGetServerSession.mockResolvedValue(sessionFor(OWNER_EMAIL))

    const response = await POST(postRequest({ note: 'a'.repeat(MAX_NOTE_LENGTH + 1) }))

    expect(response.status).toBe(400)
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('reports a failed insert instead of claiming success', async () => {
    mockGetServerSession.mockResolvedValue(sessionFor(OWNER_EMAIL))
    mockInsert.mockResolvedValue({ error: { message: 'insert failed' } })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await POST(postRequest({ note: 'hello' }))

    expect(response.status).toBe(500)
    consoleError.mockRestore()
  })
})
