import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, deliverEmail, emailConfigured, verifyTurnstile, createCalendarEvent } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  deliverEmail: vi.fn(),
  emailConfigured: vi.fn(),
  verifyTurnstile: vi.fn(),
  createCalendarEvent: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/turnstile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/turnstile')>()),
  verifyTurnstile,
}))
vi.mock('@/lib/calendar/googleClient', () => ({
  getFreeBusy: vi.fn(),
  createCalendarEvent,
}))
vi.mock('@/lib/email/transport', () => ({ deliverEmail, emailConfigured }))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/inquiries/route'

const OWN_SERVICE = '11111111-1111-4111-8111-111111111111'
const OTHER_SERVICE = '22222222-2222-4222-8222-222222222222'

const answers = [
  { question: 'What do you need?', answer: 'A new site' },
  { question: 'How soon do you need it?', answer: 'This month' },
]

/** The rate limiter's store is module-level, so each test posts from its own address. */
let ipCounter = 0
function nextIp(): string {
  ipCounter++
  return `198.51.100.${ipCounter}`
}

function post(body: Record<string, unknown>, ip = nextIp()) {
  return POST(
    new NextRequest('http://localhost:3000/api/inquiries', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ username: 'svc', name: 'Pat Visitor', 'cf-turnstile-response': 'token', ...body }),
    })
  )
}

describe('POST /api/inquiries', () => {
  beforeEach(() => {
    deliverEmail.mockReset()
    deliverEmail.mockResolvedValue({ error: null })
    emailConfigured.mockReset()
    emailConfigured.mockReturnValue(true)
    verifyTurnstile.mockReset()
    verifyTurnstile.mockResolvedValue({ ok: true, errorCodes: [] })
    createCalendarEvent.mockReset()
    db.current = new FakeSupabase({
      users: [
        { id: 'host', email: 'owner@example.com', username: 'svc', name: 'Owner' },
        { id: 'other', email: 'other@example.com', username: 'other', name: 'Other' },
      ],
      event_types: [
        { id: OWN_SERVICE, user_id: 'host', name: 'Test paid service' },
        { id: OTHER_SERVICE, user_id: 'other', name: 'Not theirs' },
      ],
    })
  })

  it.each([
    ['email', { email: 'pat@example.com' }, { email: 'pat@example.com', phone: null }],
    ['text', { phone: '+1 555 123 4567' }, { email: null, phone: '+1 555 123 4567' }],
    ['phone', { phone: '(555) 123-4567' }, { email: null, phone: '(555) 123-4567' }],
  ])('stores a %s inquiry with its contact detail and mails the owner once', async (channel, detail, stored) => {
    const res = await post({ contactPreference: channel, ...detail, intakeAnswers: answers, message: 'Evenings are best.' })
    expect(res.status).toBe(200)
    const json = await res.json()

    const rows = db.current.rows('inquiries')
    expect(rows).toHaveLength(1)
    expect(json).toEqual({ success: true, inquiryId: rows[0].id })
    expect(rows[0]).toMatchObject({
      user_id: 'host',
      name: 'Pat Visitor',
      contact_preference: channel,
      message: 'Evenings are best.',
      intake_answers: answers,
      status: 'new',
      ...stored,
    })

    expect(db.current.rows('bookings')).toHaveLength(0)
    expect(createCalendarEvent).not.toHaveBeenCalled()

    expect(deliverEmail).toHaveBeenCalledTimes(1)
    const [message] = deliverEmail.mock.calls[0]
    expect(message.to).toBe('owner@example.com')
    expect(message.from).toBe('MeetWith <bookings@meetwith.dev>')
    expect(message.subject).toBe('New inquiry from Pat Visitor')
    for (const { question, answer } of answers) {
      expect(message.html).toContain(question)
      expect(message.html).toContain(answer)
    }
    expect(message.html).toContain('Evenings are best.')
    expect(message.html).toContain('Reply to them directly')
  })

  it('names the service the visitor was looking at', async () => {
    await post({ contactPreference: 'email', email: 'pat@example.com', eventTypeId: OWN_SERVICE })
    expect(db.current.rows('inquiries')[0].event_type_id).toBe(OWN_SERVICE)
    expect(deliverEmail.mock.calls[0][0].html).toContain('Test paid service')
  })

  it('drops a service id that belongs to another host', async () => {
    const res = await post({ contactPreference: 'email', email: 'pat@example.com', eventTypeId: OTHER_SERVICE })
    expect(res.status).toBe(200)
    expect(db.current.rows('inquiries')[0].event_type_id).toBeNull()
    expect(deliverEmail.mock.calls[0][0].html).not.toContain('Not theirs')
  })

  it('escapes what the visitor typed before it goes into the email', async () => {
    await post({ contactPreference: 'email', email: 'pat@example.com', message: 'Is <b>this</b> & that ok?' })
    const html = deliverEmail.mock.calls[0][0].html as string
    expect(html).toContain('Is &lt;b&gt;this&lt;/b&gt; &amp; that ok?')
    expect(html).not.toContain('<b>this</b>')
  })

  it('refuses a failed bot check and stores nothing', async () => {
    verifyTurnstile.mockResolvedValueOnce({ ok: false, errorCodes: ['timeout-or-duplicate'] })
    const res = await post({ contactPreference: 'email', email: 'pat@example.com' })
    expect(res.status).toBe(403)
    expect(db.current.rows('inquiries')).toHaveLength(0)
    expect(deliverEmail).not.toHaveBeenCalled()
  })

  it('returns 429 on the eleventh inquiry in a minute from one address', async () => {
    const ip = nextIp()
    for (let i = 0; i < 10; i++) {
      expect((await post({ contactPreference: 'email', email: 'pat@example.com' }, ip)).status).toBe(200)
    }
    const res = await post({ contactPreference: 'email', email: 'pat@example.com' }, ip)
    expect(res.status).toBe(429)
    expect(db.current.rows('inquiries')).toHaveLength(10)
  })

  it('returns 400 and stores nothing when the contact detail is missing', async () => {
    const res = await post({ contactPreference: 'text' })
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toMatch(/Mobile number is required/)
    expect(db.current.rows('inquiries')).toHaveLength(0)
    expect(deliverEmail).not.toHaveBeenCalled()
  })

  it('stores the code of an active link on the inquiry', async () => {
    db.current.rows('short_links').push({ id: 'link-1', user_id: 'host', code: 'card2345', label: 'Market table', is_active: true })
    const res = await post({ contactPreference: 'email', email: 'pat@example.com', linkCode: 'card2345' })
    expect(res.status).toBe(200)
    expect(db.current.rows('inquiries')[0].link_code).toBe('card2345')
  })

  it("stores no code for one that is unknown or another owner's", async () => {
    db.current.rows('short_links').push({ id: 'link-2', user_id: 'other', code: 'them2345', label: 'Theirs', is_active: true })
    await post({ contactPreference: 'email', email: 'pat@example.com', linkCode: 'zzzz2345' })
    await post({ contactPreference: 'email', email: 'pat@example.com', linkCode: 'them2345' })
    const rows = db.current.rows('inquiries')
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.link_code ?? null).toBeNull()
  })

  it('rejects a malformed link code and stores nothing', async () => {
    const res = await post({ contactPreference: 'email', email: 'pat@example.com', linkCode: 'not a code' })
    expect(res.status).toBe(400)
    expect(db.current.rows('inquiries')).toHaveLength(0)
  })

  it('returns 404 for a username that does not exist', async () => {
    const res = await post({ username: 'nobody', contactPreference: 'email', email: 'pat@example.com' })
    expect(res.status).toBe(404)
    expect(db.current.rows('inquiries')).toHaveLength(0)
  })

  it('keeps the inquiry and still answers success when the email fails', async () => {
    deliverEmail.mockResolvedValueOnce({ error: { message: 'provider down' } })
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await post({ contactPreference: 'phone', phone: '555 123 4567' })
    expect(res.status).toBe(200)
    expect((await res.json()).success).toBe(true)
    expect(db.current.rows('inquiries')).toHaveLength(1)
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('delivery failed for owner@example.com'))

    errorLog.mockRestore()
  })
})
