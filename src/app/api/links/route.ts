import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { generateLinkCode } from '@/lib/links/code'
import { readEventTypeId, readLabel, shortUrl } from '@/lib/links/fields'
import { loadLinkStats } from '@/lib/links/stats'

const UNIQUE_VIOLATION = '23505'
// The first try plus up to three more when a new code is already taken
const MAX_CODE_ATTEMPTS = 4

export async function GET() {
  const session = await getServerSession(authOptions)

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ links: [] })
  }

  const links = await loadLinkStats(supabaseAdmin, session.user.id)
  if (!links) {
    return NextResponse.json({ error: 'Your links could not be loaded' }, { status: 500 })
  }

  return NextResponse.json({ links: links.map((link) => ({ ...link, short_url: shortUrl(link.code) })) })
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
  }

  const body = await request.json().catch(() => null)

  const { label, error: labelError } = readLabel(body?.label)
  if (labelError || !label) {
    return NextResponse.json({ error: labelError }, { status: 400 })
  }

  const { eventTypeId, error: serviceError } = readEventTypeId(body?.event_type_id)
  if (serviceError) {
    return NextResponse.json({ error: serviceError }, { status: 400 })
  }

  if (eventTypeId) {
    const { data: service } = await supabaseAdmin
      .from('event_types')
      .select('id')
      .eq('id', eventTypeId)
      .eq('user_id', session.user.id)
      .maybeSingle()
    if (!service) {
      return NextResponse.json({ error: 'That service could not be found' }, { status: 400 })
    }
  }

  for (let attempt = 1; attempt <= MAX_CODE_ATTEMPTS; attempt++) {
    const { data: link, error } = await supabaseAdmin
      .from('short_links')
      .insert({
        user_id: session.user.id,
        code: generateLinkCode(),
        label,
        event_type_id: eventTypeId ?? null,
        is_active: true,
      })
      .select('id, code, label, event_type_id, is_active, created_at')
      .single()

    if (link && !error) {
      return NextResponse.json({ link: { ...link, short_url: shortUrl(link.code as string) } })
    }
    if (error?.code !== UNIQUE_VIOLATION) {
      console.error('Error creating short link:', error)
      break
    }
  }

  return NextResponse.json({ error: 'The link could not be made. Please try again.' }, { status: 500 })
}
