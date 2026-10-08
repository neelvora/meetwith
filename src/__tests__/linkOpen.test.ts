import { describe, it, expect, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'
import { clientIp, linkDestination, openShortLink, visitorHash } from '@/lib/links/open'
import { looksLikeBot } from '@/lib/links/bots'

const BROWSER = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
const MORNING = new Date('2026-10-08T09:00:00.000Z')
const EVENING = new Date('2026-10-08T22:30:00.000Z')
const NEXT_DAY = new Date('2026-10-09T09:00:00.000Z')

describe('opening a short link', () => {
  let db: FakeSupabase

  beforeEach(() => {
    db = new FakeSupabase({
      users: [{ id: 'owner', username: 'svc-test' }],
      event_types: [{ id: 'svc-paid', user_id: 'owner', slug: 'test-paid-service', name: 'Test paid service' }],
      short_links: [
        { id: 'link-questions', user_id: 'owner', code: 'qstn2345', label: 'Market table', event_type_id: null, is_active: true },
        { id: 'link-service', user_id: 'owner', code: 'srvc2345', label: 'Paid card', event_type_id: 'svc-paid', is_active: true },
        { id: 'link-off', user_id: 'owner', code: 'off23456', label: 'Old flyer', event_type_id: null, is_active: false },
      ],
    })
  })

  function open(code: string, userAgent: string | null = BROWSER, now = MORNING, ip = '203.0.113.7') {
    return openShortLink(db.asClient(), code, { userAgent, ip, now })
  }

  it('records one link_open row for a known code and returns where to go', async () => {
    const opened = await open('srvc2345')
    expect(opened).toEqual({ username: 'svc-test', slug: 'test-paid-service', recorded: true })

    const rows = db.rows('booking_events')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ user_id: 'owner', event_type: 'link_open', user_agent: BROWSER })
    const data = rows[0].event_data as Record<string, unknown>
    expect(data).toMatchObject({ code: 'srvc2345', link_id: 'link-service', bot: false })
    expect(data.visitor).toMatch(/^[0-9a-f]{16}$/)
    expect(rows[0]).not.toHaveProperty('ip_address')
    expect(JSON.stringify(rows[0])).not.toContain('203.0.113.7')
  })

  it('returns no service for a link that opens the questions', async () => {
    expect(await open('qstn2345')).toEqual({ username: 'svc-test', slug: null, recorded: true })
  })

  it('reads a code typed in capitals', async () => {
    expect(await open('SRVC2345')).toMatchObject({ username: 'svc-test' })
    expect(db.rows('booking_events')).toHaveLength(1)
  })

  it('gives one visitor the same hash all day and a new one the next day', async () => {
    await open('qstn2345', BROWSER, MORNING)
    await open('qstn2345', BROWSER, EVENING)
    await open('qstn2345', BROWSER, NEXT_DAY)
    const hashes = db.rows('booking_events').map((r) => (r.event_data as { visitor: string }).visitor)
    expect(hashes[0]).toBe(hashes[1])
    expect(hashes[2]).not.toBe(hashes[0])
    expect(visitorHash('203.0.113.7', BROWSER, MORNING)).toBe(hashes[0])
    expect(visitorHash('203.0.113.8', BROWSER, MORNING)).not.toBe(hashes[0])
  })

  it('marks a bot user agent as a bot and still sends it on', async () => {
    const opened = await open('qstn2345', 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)')
    expect(opened).toMatchObject({ username: 'svc-test' })
    expect((db.rows('booking_events')[0].event_data as { bot: boolean }).bot).toBe(true)
  })

  it.each([['nosuchcd'], ['off23456'], ['not a code!']])('returns null and records nothing for %s', async (code) => {
    expect(await open(code)).toBeNull()
    expect(db.rows('booking_events')).toHaveLength(0)
  })

  it('builds the booking page address with the code and the service', () => {
    expect(linkDestination({ username: 'svc-test', slug: 'test-paid-service' }, 'srvc2345')).toBe(
      '/svc-test?ref=srvc2345&service=test-paid-service'
    )
    expect(linkDestination({ username: 'svc-test', slug: null }, 'qstn2345')).toBe('/svc-test?ref=qstn2345')
  })

  it('reads the client address from the proxy headers, or unknown', () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': '198.51.100.4, 10.0.0.1' }))).toBe('198.51.100.4')
    expect(clientIp(new Headers({ 'x-real-ip': '198.51.100.5' }))).toBe('198.51.100.5')
    expect(clientIp(new Headers())).toBe('unknown')
  })
})

describe('the bot check', () => {
  it.each([
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'facebookexternalhit/1.1',
    'WhatsApp/2.23.20.0',
    'curl/8.4.0',
    'python-requests/2.31.0',
    'Mozilla/5.0 HeadlessChrome/120.0.0.0',
    '',
  ])('flags %s', (agent) => {
    expect(looksLikeBot(agent)).toBe(true)
  })

  it('lets a phone browser through', () => {
    expect(looksLikeBot(BROWSER)).toBe(false)
  })
})
