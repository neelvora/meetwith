import { describe, it, expect, vi } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'
import { loadLinkStats, summarizeLinks } from '@/lib/links/stats'

const card = { id: 'link-card', code: 'card2345' }
const flyer = { id: 'link-flyer', code: 'flyr2345' }
const quiet = { id: 'link-quiet', code: 'qiet2345' }

function open(code: string, visitor: string, bot = false) {
  return { event_type: 'link_open', event_data: { code, link_id: 'x', visitor, bot } }
}

describe('summarizeLinks', () => {
  it('counts each kind of row against the right link', () => {
    const events = [
      open('card2345', 'aaaa'),
      open('card2345', 'aaaa'),
      open('card2345', 'bbbb'),
      open('card2345', 'cccc', true),
      open('flyr2345', 'aaaa'),
      { event_type: 'intake_started', event_data: { questionCount: 2, ref: 'card2345' } },
      { event_type: 'intake_started', event_data: { questionCount: 2, ref: 'card2345' } },
      { event_type: 'intake_started', event_data: { questionCount: 2 } },
      { event_type: 'intake_started', event_data: { questionCount: 2, ref: 'madeup12' } },
      { event_type: 'page_view', event_data: { ref: 'card2345' } },
    ]
    const bookings = [
      { link_code: 'card2345', payment_status: null },
      { link_code: 'card2345', payment_status: 'succeeded' },
      { link_code: 'card2345', payment_status: 'expired' },
      { link_code: 'flyr2345', payment_status: 'pending' },
      { link_code: null },
    ]
    const inquiries = [{ link_code: 'flyr2345' }, { link_code: 'flyr2345' }, { link_code: null }]

    const [cardStats, flyerStats, quietStats] = summarizeLinks([card, flyer, quiet], events, bookings, inquiries)

    expect(cardStats).toEqual({ ...card, stats: { opens: 2, hits: 4, intakeStarts: 2, bookings: 2, inquiries: 0 } })
    expect(flyerStats.stats).toEqual({ opens: 1, hits: 1, intakeStarts: 0, bookings: 1, inquiries: 2 })
    expect(quietStats.stats).toEqual({ opens: 0, hits: 0, intakeStarts: 0, bookings: 0, inquiries: 0 })
  })

  it('shows zeros for a link with no rows at all', () => {
    expect(summarizeLinks([quiet], [], [], [])).toEqual([
      { ...quiet, stats: { opens: 0, hits: 0, intakeStarts: 0, bookings: 0, inquiries: 0 } },
    ])
  })
})

describe('loadLinkStats', () => {
  const created = '2026-10-01T00:00:00.000Z'

  it("reads only this owner's rows and pages past 1000 events", async () => {
    const opens = Array.from({ length: 1205 }, (_, i) => ({
      id: `ev-${i}`,
      user_id: 'owner',
      event_type: 'link_open',
      event_data: { code: 'card2345', link_id: 'link-card', visitor: `v${i % 300}`, bot: false },
      created_at: new Date(Date.parse(created) + (i + 1) * 1000).toISOString(),
    }))
    const db = new FakeSupabase({
      event_types: [{ id: 'svc', user_id: 'owner', name: 'Test paid service', slug: 'test-paid-service' }],
      short_links: [
        { id: 'link-card', user_id: 'owner', code: 'card2345', label: 'Market table', event_type_id: 'svc', is_active: true, created_at: created },
        { id: 'link-theirs', user_id: 'other', code: 'them2345', label: 'Theirs', event_type_id: null, is_active: true, created_at: created },
      ],
      booking_events: [
        ...opens,
        { id: 'ev-other', user_id: 'other', event_type: 'link_open', event_data: { code: 'card2345', visitor: 'zz', bot: false }, created_at: '2026-10-02T00:00:00.000Z' },
        { id: 'ev-start', user_id: 'owner', event_type: 'intake_started', event_data: { ref: 'card2345' }, created_at: '2026-10-02T00:00:00.000Z' },
      ],
      bookings: [{ id: 'b1', user_id: 'owner', link_code: 'card2345', created_at: '2026-10-03T00:00:00.000Z' }],
      inquiries: [{ id: 'i1', user_id: 'owner', link_code: 'card2345', created_at: '2026-10-03T00:00:00.000Z' }],
    })

    const links = await loadLinkStats(db.asClient(), 'owner')
    expect(links).toHaveLength(1)
    expect(links![0]).toMatchObject({
      code: 'card2345',
      label: 'Market table',
      event_types: { name: 'Test paid service', slug: 'test-paid-service' },
      stats: { opens: 300, hits: 1205, intakeStarts: 1, bookings: 1, inquiries: 1 },
    })
  })

  it('returns null and logs when the links cannot be read', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = {
      from: () => ({
        select: () => ({
          eq: () => ({ order: async () => ({ data: null, error: { code: '42P01', message: 'relation "short_links" does not exist' } }) }),
        }),
      }),
    }
    expect(await loadLinkStats(broken as never, 'owner')).toBeNull()
    expect(errorLog).toHaveBeenCalled()
    errorLog.mockRestore()
  })
})
