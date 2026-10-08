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
import { GET, POST, PATCH } from '@/app/api/intake/route'
import { PUT, DELETE } from '@/app/api/intake/[id]/route'

const OWNER = { user: { id: 'owner', email: 'owner@example.com' } }

function request(method: string, body?: unknown) {
  return new NextRequest('http://localhost:3000/api/intake', {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const params = (id: string) => ({ params: Promise.resolve({ id }) })

function options(count: number) {
  return Array.from({ length: count }, (_, i) => ({ label: `Answer ${i + 1}`, event_type_id: null, reason: '' }))
}

describe('intake questions API', () => {
  beforeEach(() => {
    getServerSession.mockReset()
    getServerSession.mockResolvedValue(OWNER)
    db.current = new FakeSupabase({
      event_types: [
        { id: 'svc-build', user_id: 'owner', name: 'Site build' },
        { id: 'svc-intro', user_id: 'owner', name: 'Intro call' },
        { id: 'svc-theirs', user_id: 'someone-else', name: 'Not yours' },
      ],
    })
  })

  it('creates a question with its options in order', async () => {
    const res = await POST(
      request('POST', {
        prompt: '  What do you need?  ',
        options: [
          { label: 'A new site', event_type_id: 'svc-build', reason: 'A build covers design and launch.' },
          { label: 'Not sure yet', event_type_id: '', reason: '' },
        ],
      })
    )
    expect(res.status).toBe(200)

    const [question] = db.current.rows('intake_questions')
    expect(question).toMatchObject({ user_id: 'owner', prompt: 'What do you need?', is_active: true, sort_index: 0 })
    expect(db.current.rows('intake_options')).toEqual([
      expect.objectContaining({ question_id: question.id, label: 'A new site', event_type_id: 'svc-build', reason: 'A build covers design and launch.', sort_index: 0 }),
      expect.objectContaining({ question_id: question.id, label: 'Not sure yet', event_type_id: null, reason: null, sort_index: 1 }),
    ])

    const list = await (await GET()).json()
    expect(list.questions).toHaveLength(1)
    expect(list.questions[0].options.map((o: { label: string }) => o.label)).toEqual(['A new site', 'Not sure yet'])
  })

  it('rejects an empty prompt', async () => {
    const res = await POST(request('POST', { prompt: '   ', options: options(2) }))
    expect(res.status).toBe(400)
    expect(db.current.rows('intake_questions')).toHaveLength(0)
  })

  it('rejects an option without a label', async () => {
    const res = await POST(request('POST', { prompt: 'What do you need?', options: [{ label: '' }] }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Answer 1 needs a label')
    expect(db.current.rows('intake_questions')).toHaveLength(0)
  })

  it('rejects a service that belongs to someone else', async () => {
    const res = await POST(
      request('POST', { prompt: 'What do you need?', options: [{ label: 'This', event_type_id: 'svc-theirs' }] })
    )
    expect(res.status).toBe(400)
    expect(db.current.rows('intake_questions')).toHaveLength(0)
  })

  it('rejects more than ten options', async () => {
    const res = await POST(request('POST', { prompt: 'What do you need?', options: options(11) }))
    expect(res.status).toBe(400)
    expect(db.current.rows('intake_questions')).toHaveLength(0)
  })

  it('rejects an eleventh question', async () => {
    for (let i = 0; i < 10; i++) {
      expect((await POST(request('POST', { prompt: `Question ${i + 1}` }))).status).toBe(200)
    }
    const res = await POST(request('POST', { prompt: 'One too many' }))
    expect(res.status).toBe(400)
    expect(db.current.rows('intake_questions')).toHaveLength(10)
  })

  it('replaces the whole option list on PUT', async () => {
    await POST(request('POST', { prompt: 'What do you need?', options: options(3) }))
    const [question] = db.current.rows('intake_questions')

    const res = await PUT(
      request('PUT', {
        prompt: 'What brings you here?',
        is_active: false,
        options: [{ label: 'Just a chat', event_type_id: 'svc-intro', reason: 'A short call is the easiest start.' }],
      }),
      params(question.id as string)
    )
    expect(res.status).toBe(200)

    expect(db.current.rows('intake_questions')[0]).toMatchObject({ prompt: 'What brings you here?', is_active: false })
    expect(db.current.rows('intake_options')).toEqual([
      expect.objectContaining({ question_id: question.id, label: 'Just a chat', event_type_id: 'svc-intro', sort_index: 0 }),
    ])
  })

  it('keeps the question as it was when the new options fail to save', async () => {
    await POST(request('POST', { prompt: 'What do you need?', options: options(2) }))
    const [question] = db.current.rows('intake_questions')
    db.current.failNext('intake_options', 'insert')

    const res = await PUT(
      request('PUT', { prompt: 'Changed', options: [{ label: 'Only this' }] }),
      params(question.id as string)
    )
    expect(res.status).toBe(500)
    expect(db.current.rows('intake_questions')[0].prompt).toBe('What do you need?')
    expect(db.current.rows('intake_options').map((o) => o.label)).toEqual(['Answer 1', 'Answer 2'])
  })

  it('keeps the old options when they cannot be cleared', async () => {
    await POST(request('POST', { prompt: 'What do you need?', options: options(2) }))
    const [question] = db.current.rows('intake_questions')
    db.current.failNext('intake_options', 'delete')

    const res = await PUT(
      request('PUT', { prompt: 'Changed', options: [{ label: 'Only this' }] }),
      params(question.id as string)
    )
    expect(res.status).toBe(500)
    expect(db.current.rows('intake_options').map((o) => o.label)).toEqual(['Answer 1', 'Answer 2'])
  })

  it('rejects a PUT that points an answer at someone else\'s service and changes nothing', async () => {
    await POST(request('POST', { prompt: 'What do you need?', options: options(2) }))
    const [question] = db.current.rows('intake_questions')

    const res = await PUT(
      request('PUT', { prompt: 'Changed', options: [{ label: 'This', event_type_id: 'svc-theirs' }] }),
      params(question.id as string)
    )
    expect(res.status).toBe(400)
    expect(db.current.rows('intake_questions')[0].prompt).toBe('What do you need?')
    expect(db.current.rows('intake_options').map((o) => o.label)).toEqual(['Answer 1', 'Answer 2'])
  })

  it('returns 404 when updating a question that is not yours', async () => {
    db.current.rows('intake_questions').push({ id: 'q-theirs', user_id: 'someone-else', prompt: 'Theirs' })
    const res = await PUT(request('PUT', { prompt: 'Mine now', options: [] }), params('q-theirs'))
    expect(res.status).toBe(404)
    expect(db.current.rows('intake_questions')[0].prompt).toBe('Theirs')
  })

  it('deletes a question', async () => {
    await POST(request('POST', { prompt: 'What do you need?', options: options(2) }))
    const [question] = db.current.rows('intake_questions')

    const res = await DELETE(request('DELETE'), params(question.id as string))
    expect(res.status).toBe(200)
    expect(db.current.rows('intake_questions')).toHaveLength(0)
  })

  it('puts a new question last after one in the middle was deleted', async () => {
    for (const prompt of ['First', 'Second', 'Third']) await POST(request('POST', { prompt }))
    const second = db.current.rows('intake_questions')[1]
    await DELETE(request('DELETE'), params(second.id as string))

    await POST(request('POST', { prompt: 'Fourth' }))
    expect(db.current.rows('intake_questions').map((q) => q.sort_index)).toEqual([0, 2, 3])
  })

  it('reorders questions', async () => {
    await POST(request('POST', { prompt: 'First' }))
    await POST(request('POST', { prompt: 'Second' }))
    const [first, second] = db.current.rows('intake_questions')

    const res = await PATCH(
      request('PATCH', { order: [{ id: second.id, sort_index: 0 }, { id: first.id, sort_index: 1 }] })
    )
    expect(res.status).toBe(200)

    const list = await (await GET()).json()
    expect(list.questions.map((q: { prompt: string }) => q.prompt)).toEqual(['Second', 'First'])
  })

  it.each([
    ['a missing list', {}],
    ['an empty entry', { order: [null] }],
    ['an entry without an id', { order: [{ sort_index: 0 }] }],
    ['a sort index that is not a whole number', { order: [{ id: 'q', sort_index: 'first' }] }],
    ['a negative sort index', { order: [{ id: 'q', sort_index: -1 }] }],
  ])('rejects a reorder with %s', async (_label, body) => {
    const res = await PATCH(request('PATCH', body))
    expect(res.status).toBe(400)
  })

  it('reports a reorder that the database refuses', async () => {
    await POST(request('POST', { prompt: 'First' }))
    const [first] = db.current.rows('intake_questions')
    db.current.failNext('intake_questions', 'update')

    const res = await PATCH(request('PATCH', { order: [{ id: first.id, sort_index: 1 }] }))
    expect(res.status).toBe(500)
  })

  it('turns away a caller who is not signed in', async () => {
    getServerSession.mockResolvedValue(null)

    expect((await GET()).status).toBe(401)
    expect((await POST(request('POST', { prompt: 'Hello' }))).status).toBe(401)
    expect((await PATCH(request('PATCH', { order: [] }))).status).toBe(401)
    expect((await PUT(request('PUT', { prompt: 'Hello' }), params('q'))).status).toBe(401)
    expect((await DELETE(request('DELETE'), params('q'))).status).toBe(401)
    expect(db.current.rows('intake_questions')).toHaveLength(0)
  })
})
