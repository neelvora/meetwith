import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { isOwner } from '@/lib/ownerAuth'
import { supabaseAdmin } from '@/lib/supabase/server'

export const MAX_NOTE_LENGTH = 4000

export async function POST(request: Request) {
  const session = await getServerSession(authOptions)

  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // The whole gate. Whether the request came from the widget, a hand-written
  // fetch, or curl with a stolen-looking cookie makes no difference here.
  if (!isOwner(session)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
  }

  try {
    const body = await request.json()
    const { note, route, context } = body

    if (typeof note !== 'string' || !note.trim()) {
      return NextResponse.json({ error: 'Note is required' }, { status: 400 })
    }

    if (note.length > MAX_NOTE_LENGTH) {
      return NextResponse.json(
        { error: `Note must be ${MAX_NOTE_LENGTH} characters or fewer` },
        { status: 400 }
      )
    }

    const { error } = await supabaseAdmin.from('owner_notes').insert({
      owner_email: session.user.email,
      route: typeof route === 'string' ? route : null,
      note: note.trim(),
      context: context ?? null,
    })

    if (error) {
      console.error('Error saving owner note:', error)
      return NextResponse.json({ error: 'Failed to save note' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error saving owner note:', error)
    return NextResponse.json({ error: 'Failed to save note' }, { status: 500 })
  }
}
