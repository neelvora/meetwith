import { createHash } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { looksLikeBot } from './bots'
import { normalizeLinkCode } from './code'

export interface OpenContext {
  userAgent: string | null
  ip: string | null
  now: Date
}

export interface OpenedLink {
  username: string
  slug: string | null
  recorded: boolean
}

interface HeaderReader {
  get(name: string): string | null
}

/** The visitor's address as the proxy reports it, read the same way getClientId does. */
export function clientIp(headers: HeaderReader): string {
  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0].trim() || 'unknown'
  return headers.get('x-real-ip')?.trim() || 'unknown'
}

/**
 * The same for one visitor on one browser for one UTC day, and different on
 * the next. Counting distinct values counts people per day without keeping
 * anyone's address.
 */
export function visitorHash(ip: string | null, userAgent: string | null, now: Date): string {
  const day = now.toISOString().slice(0, 10)
  return createHash('sha256')
    .update(`${ip || 'unknown'}\n${userAgent || ''}\n${day}`)
    .digest('hex')
    .slice(0, 16)
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

/**
 * Look up an active short link and record that it was opened. Returns null
 * for a code that does not exist or was turned off, and records nothing then.
 */
export async function openShortLink(
  db: SupabaseClient,
  rawCode: string,
  context: OpenContext
): Promise<OpenedLink | null> {
  const code = normalizeLinkCode(rawCode)
  if (!code) return null

  const { data: link, error } = await db
    .from('short_links')
    .select('id, user_id, code, is_active, users (username), event_types (slug)')
    .eq('code', code)
    .maybeSingle()

  if (error) {
    console.error('Error looking up short link:', error)
    return null
  }
  if (!link || link.is_active === false) return null

  const owner = one(link.users as { username: string | null } | { username: string | null }[] | null)
  if (!owner?.username) return null
  const service = one(link.event_types as { slug: string } | { slug: string }[] | null)

  const { error: insertError } = await db.from('booking_events').insert({
    user_id: link.user_id,
    event_type: 'link_open',
    event_data: {
      code: link.code,
      link_id: link.id,
      visitor: visitorHash(context.ip, context.userAgent, context.now),
      bot: looksLikeBot(context.userAgent),
    },
    user_agent: context.userAgent || null,
  })

  if (insertError) {
    // The visitor still gets where they were going
    console.error('Error recording short link open:', insertError)
  }

  return { username: owner.username, slug: service?.slug ?? null, recorded: !insertError }
}

/** Where an opened link sends the visitor: the questions, or straight to one service. */
export function linkDestination(opened: Pick<OpenedLink, 'username' | 'slug'>, code: string): string {
  const params = new URLSearchParams({ ref: code })
  if (opened.slug) params.set('service', opened.slug)
  return `/${encodeURIComponent(opened.username)}?${params.toString()}`
}
