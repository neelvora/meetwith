import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import type { BookingEventType } from '@/lib/analytics'
import { checkRateLimit, getClientId, RATE_LIMITS } from '@/lib/rateLimit'

const MAX_BODY_BYTES = 2048
const MAX_USERNAME_LENGTH = 100
const MAX_HEADER_LENGTH = 512

const matches = (pattern: RegExp) => (value: unknown) => typeof value === 'string' && pattern.test(value)
const isCount = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 1000

const isRef = matches(/^[A-Za-z0-9_-]{1,64}$/)

// The events the booking page sends, and the only fields each may carry
const EVENT_FIELDS = new Map<BookingEventType, Record<string, (value: unknown) => boolean>>([
  ['page_view', { eventTypesCount: isCount, ref: isRef }],
  ['intake_started', { questionCount: isCount, ref: isRef }],
  ['slot_selected', {
    eventTypeId: matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
    date: matches(/^\d{4}-\d{2}-\d{2}$/),
    timezone: matches(/^[A-Za-z0-9_+/:-]{1,64}$/),
  }],
])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseEvent(text: string) {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return null
  }
  if (!isPlainObject(body)) return null

  const { username, eventType, eventData = {}, ...rest } = body
  if (Object.keys(rest).length > 0) return null
  if (typeof username !== 'string' || !username || username.length > MAX_USERNAME_LENGTH) return null

  const fields = EVENT_FIELDS.get(eventType as BookingEventType)
  if (!fields || !isPlainObject(eventData)) return null
  const known = Object.entries(eventData).every(
    ([key, value]) => Object.hasOwn(fields, key) && fields[key](value)
  )
  if (!known) return null

  return { username, eventType: eventType as BookingEventType, eventData }
}

function invalidRequest() {
  return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
}

export async function POST(request: NextRequest) {
  try {
    const limit = checkRateLimit(`analytics:${getClientId(request)}`, RATE_LIMITS.analytics)
    if (!limit.success) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': limit.resetIn.toString() } }
      )
    }

    if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return invalidRequest()
    const text = await request.text()
    if (Buffer.byteLength(text) > MAX_BODY_BYTES) return invalidRequest()

    const event = parseEvent(text)
    if (!event) return invalidRequest()
    const { username, eventType, eventData } = event

    if (!supabaseAdmin) {
      // Silently succeed if no database - analytics shouldn't block UX
      return NextResponse.json({ success: true })
    }

    // Look up user by username to get their ID
    const { data: user } = await supabaseAdmin
      .from('users')
      .select('id')
      .eq('username', username)
      .single()

    if (!user) {
      // Silently succeed - don't expose user existence
      return NextResponse.json({ success: true })
    }

    // Track the event
    const { error } = await supabaseAdmin
      .from('booking_events')
      .insert({
        user_id: user.id,
        event_type: eventType,
        event_data: eventData,
        referrer: request.headers.get('referer')?.slice(0, MAX_HEADER_LENGTH) || null,
        user_agent: request.headers.get('user-agent')?.slice(0, MAX_HEADER_LENGTH) || null,
      })

    if (error) {
      console.error('Error tracking analytics:', error)
      // Still return success - analytics shouldn't break UX
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Analytics tracking error:', error)
    // Silently succeed - analytics shouldn't break the booking flow
    return NextResponse.json({ success: true })
  }
}
