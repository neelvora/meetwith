import type { SupabaseClient } from '@supabase/supabase-js'

export interface LinkCounts {
  /** Distinct visitors per day who opened the link, bots left out */
  opens: number
  /** Every recorded open, bots and refreshes included */
  hits: number
  /** Visitors who arrived through the link and answered the first question */
  intakeStarts: number
  bookings: number
  inquiries: number
}

interface EventRow {
  event_type: string
  event_data: Record<string, unknown> | null
}

interface BookingRow {
  link_code: string | null
  payment_status?: string | null
}

interface InquiryRow {
  link_code: string | null
}

export type WithCounts<T> = T & { stats: LinkCounts }

/**
 * Turn raw rows into counts per link. Opens are matched on event_data.code,
 * intake starts on event_data.ref, and bookings and inquiries on link_code.
 * A paid booking whose hold ran out before payment is not counted.
 */
export function summarizeLinks<T extends { code: string }>(
  links: T[],
  events: EventRow[],
  bookings: BookingRow[],
  inquiries: InquiryRow[]
): WithCounts<T>[] {
  const visitors = new Map<string, Set<string>>()
  const counts = new Map<string, LinkCounts>()
  for (const link of links) {
    counts.set(link.code, { opens: 0, hits: 0, intakeStarts: 0, bookings: 0, inquiries: 0 })
    visitors.set(link.code, new Set())
  }

  for (const event of events) {
    const data = event.event_data || {}
    if (event.event_type === 'link_open') {
      const entry = typeof data.code === 'string' ? counts.get(data.code) : undefined
      if (!entry) continue
      entry.hits++
      if (data.bot !== true && typeof data.visitor === 'string') {
        visitors.get(data.code as string)!.add(data.visitor)
      }
    } else if (event.event_type === 'intake_started') {
      const entry = typeof data.ref === 'string' ? counts.get(data.ref) : undefined
      if (entry) entry.intakeStarts++
    }
  }

  for (const booking of bookings) {
    if (booking.payment_status === 'expired') continue
    const entry = booking.link_code ? counts.get(booking.link_code) : undefined
    if (entry) entry.bookings++
  }

  for (const inquiry of inquiries) {
    const entry = inquiry.link_code ? counts.get(inquiry.link_code) : undefined
    if (entry) entry.inquiries++
  }

  return links.map((link) => {
    const stats = counts.get(link.code)!
    return { ...link, stats: { ...stats, opens: visitors.get(link.code)!.size } }
  })
}

export interface ShortLinkRow {
  id: string
  code: string
  label: string
  event_type_id: string | null
  is_active: boolean
  created_at: string
  event_types: { name: string; slug: string } | null
}

const PAGE_SIZE = 1000

type PagedQuery = PromiseLike<{ data: unknown; error: unknown }>

// The API returns at most 1000 rows per request, so read until a short page
async function readAllPages<T>(page: (from: number, to: number) => PagedQuery): Promise<{ rows: T[]; error: unknown }> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1)
    if (error) return { rows, error }
    const batch = (data as T[] | null) || []
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) return { rows, error: null }
  }
}

/**
 * The owner's links, newest first, each with its counts. Null when anything
 * could not be read, for example before the short links migration has run.
 */
export async function loadLinkStats(db: SupabaseClient, userId: string): Promise<WithCounts<ShortLinkRow>[] | null> {
  const { data, error } = await db
    .from('short_links')
    .select('id, code, label, event_type_id, is_active, created_at, event_types (name, slug)')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error loading short links:', error)
    return null
  }

  const links = ((data || []) as unknown as Array<ShortLinkRow & { event_types: unknown }>).map((row) => ({
    ...row,
    event_types: (Array.isArray(row.event_types) ? row.event_types[0] : row.event_types) ?? null,
  })) as ShortLinkRow[]
  if (links.length === 0) return []

  const codes = links.map((link) => link.code)
  // Nothing can have come through a link before the first one was made
  const since = links.reduce((oldest, link) => (link.created_at < oldest ? link.created_at : oldest), links[0].created_at)

  const [events, bookings, inquiries] = await Promise.all([
    readAllPages<EventRow>((from, to) =>
      db
        .from('booking_events')
        .select('event_type, event_data')
        .eq('user_id', userId)
        .in('event_type', ['link_open', 'intake_started'])
        .gte('created_at', since)
        .order('created_at', { ascending: true })
        .range(from, to)
    ),
    readAllPages<BookingRow>((from, to) =>
      db
        .from('bookings')
        .select('link_code, payment_status')
        .eq('user_id', userId)
        .in('link_code', codes)
        .order('created_at', { ascending: true })
        .range(from, to)
    ),
    readAllPages<InquiryRow>((from, to) =>
      db
        .from('inquiries')
        .select('link_code')
        .eq('user_id', userId)
        .in('link_code', codes)
        .order('created_at', { ascending: true })
        .range(from, to)
    ),
  ])

  const failed = events.error || bookings.error || inquiries.error
  if (failed) {
    console.error('Error loading short link counts:', failed)
    return null
  }

  return summarizeLinks(links, events.rows, bookings.rows, inquiries.rows)
}
