import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { readLabel } from '@/lib/links/fields'

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions)
  const { id } = await params

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
  }

  const body = await request.json().catch(() => null)
  const changes: { label?: string; is_active?: boolean } = {}

  if (body?.label !== undefined) {
    const { label, error } = readLabel(body.label)
    if (error || !label) return NextResponse.json({ error }, { status: 400 })
    changes.label = label
  }

  if (body?.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') {
      return NextResponse.json({ error: 'is_active must be true or false' }, { status: 400 })
    }
    changes.is_active = body.is_active
  }

  if (Object.keys(changes).length === 0) {
    return NextResponse.json({ error: 'Nothing to change' }, { status: 400 })
  }

  const { data: existing } = await supabaseAdmin
    .from('short_links')
    .select('id')
    .eq('id', id)
    .eq('user_id', session.user.id)
    .maybeSingle()

  if (!existing) {
    return NextResponse.json({ error: 'Link not found' }, { status: 404 })
  }

  const { data: link, error } = await supabaseAdmin
    .from('short_links')
    .update({ ...changes, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', session.user.id)
    .select('id, code, label, event_type_id, is_active, created_at')
    .single()

  if (error || !link) {
    console.error('Error updating short link:', error)
    return NextResponse.json({ error: 'Failed to update the link' }, { status: 500 })
  }

  return NextResponse.json({ link })
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions)
  const { id } = await params

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
  }

  const { data: existing } = await supabaseAdmin
    .from('short_links')
    .select('id')
    .eq('id', id)
    .eq('user_id', session.user.id)
    .maybeSingle()

  if (!existing) {
    return NextResponse.json({ error: 'Link not found' }, { status: 404 })
  }

  const { error } = await supabaseAdmin
    .from('short_links')
    .delete()
    .eq('id', id)
    .eq('user_id', session.user.id)

  if (error) {
    console.error('Error deleting short link:', error)
    return NextResponse.json({ error: 'Failed to delete the link' }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
