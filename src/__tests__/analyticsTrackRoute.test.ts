import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/analytics/track/route'

const SERVICE = '11111111-1111-4111-8111-111111111111'

// The rate limiter's store is module-level, so each request gets its own address
let ipCounter = 0

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new NextRequest('https://meetwith.dev/api/analytics/track', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': `198.51.100.${++ipCounter}`,
        ...headers,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  )
}

const event = (eventType: string, eventData?: unknown) => ({ username: 'host', eventType, eventData })

beforeEach(() => {
  db.current = new FakeSupabase({
    users: [{ id: 'owner', username: 'host' }],
    booking_events: [],
  })
})

describe('analytics track route accepts what the booking page sends', () => {
  it.each([
    ['page_view', { eventTypesCount: 3 }],
    ['page_view', { eventTypesCount: 0, ref: 'qstn2345' }],
    ['intake_started', { questionCount: 2, ref: 'linked-in_1' }],
    ['slot_selected', { eventTypeId: SERVICE, date: '2026-12-30', timezone: 'America/Argentina/ComodRivadavia' }],
    ['page_view', undefined],
  ])('stores %s %o', async (eventType, eventData) => {
    const response = await post(event(eventType, eventData))

    expect(response.status).toBe(200)
    expect(db.current.rows('booking_events')).toHaveLength(1)
    expect(db.current.rows('booking_events')[0]).toMatchObject({
      user_id: 'owner',
      event_type: eventType,
      event_data: eventData ?? {},
    })
  })

  it('cuts long referrer and user agent headers', async () => {
    const response = await post(event('page_view'), {
      referer: `https://example.com/${'r'.repeat(5000)}`,
      'user-agent': 'u'.repeat(5000),
    })

    expect(response.status).toBe(200)
    const [row] = db.current.rows('booking_events')
    expect(row.referrer).toHaveLength(512)
    expect(row.user_agent).toHaveLength(512)
  })
})

describe('analytics track route refuses everything else', () => {
  it.each([
    ['a body that is not JSON', 'not json'],
    ['a body that is not an object', 'null'],
    ['an array body', '[]'],
    ['an oversized body', JSON.stringify(event('page_view')) + ' '.repeat(3000)],
    ['an unknown top-level field', { ...event('page_view'), extra: 'x' }],
    ['a missing username', { eventType: 'page_view' }],
    ['a username that is not a string', { username: { a: 1 }, eventType: 'page_view' }],
    ['a long username', { username: 'u'.repeat(101), eventType: 'page_view' }],
    ['a missing event type', { username: 'host' }],
    ['a server-only event type', event('booking_created')],
    ['an inherited property as event type', event('toString')],
    ['event data that is not an object', event('page_view', 'x')],
    ['array event data', event('page_view', [1])],
    ['an unknown data field', event('page_view', { pad: 'x' })],
    ['a field from another event type', event('page_view', { questionCount: 1 })],
    ['a long ref', event('page_view', { ref: 'r'.repeat(65) })],
    ['a nested ref', event('page_view', { ref: { a: 1 } })],
    ['a fractional count', event('page_view', { eventTypesCount: 1.5 })],
    ['a huge count', event('intake_started', { questionCount: 1e9 })],
    ['a service id that is not a UUID', event('slot_selected', { eventTypeId: 'x' })],
    ['a date in another shape', event('slot_selected', { date: 'tomorrow' })],
    ['a long timezone', event('slot_selected', { timezone: 't'.repeat(65) })],
  ])('answers 400 to %s and stores nothing', async (_name, body) => {
    const response = await post(body)

    expect(response.status).toBe(400)
    expect(db.current.rows('booking_events')).toHaveLength(0)
  })

  it('refuses a body whose declared length is over the cap', async () => {
    const response = await post(event('page_view'), { 'content-length': '4000000' })

    expect(response.status).toBe(400)
    expect(db.current.rows('booking_events')).toHaveLength(0)
  })
})

describe('analytics track route rate limit', () => {
  it('answers 429 after 60 posts a minute from one address', async () => {
    const headers = { 'x-forwarded-for': '203.0.113.9' }
    for (let i = 0; i < 60; i++) {
      expect((await post(event('page_view'), headers)).status).toBe(200)
    }

    const refused = await post(event('page_view'), headers)

    expect(refused.status).toBe(429)
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(db.current.rows('booking_events')).toHaveLength(60)
    expect((await post(event('page_view'))).status).toBe(200)
  })
})
