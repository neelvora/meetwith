import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { ownsEventTypes, readIntakeQuestion, replaceOptions } from '@/lib/intake/questions'

export async function PUT(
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

  const parsed = readIntakeQuestion(await request.json().catch(() => null))
  if (parsed.error || !parsed.fields) {
    return NextResponse.json({ error: parsed.error }, { status: 400 })
  }
  const { prompt, is_active, options } = parsed.fields

  const { data: existing } = await supabaseAdmin
    .from('intake_questions')
    .select('id')
    .eq('id', id)
    .eq('user_id', session.user.id)
    .single()

  if (!existing) {
    return NextResponse.json({ error: 'Question not found' }, { status: 404 })
  }

  if (!(await ownsEventTypes(supabaseAdmin, session.user.id, options))) {
    return NextResponse.json({ error: 'An answer suggests a service that is not yours' }, { status: 400 })
  }

  const { data: question, error } = await supabaseAdmin
    .from('intake_questions')
    .update({ prompt, is_active, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', session.user.id)
    .select('id, user_id, prompt, sort_index, is_active')
    .single()

  if (error || !question) {
    console.error('Error updating intake question:', error)
    return NextResponse.json({ error: 'Failed to update question' }, { status: 500 })
  }

  if (!(await replaceOptions(supabaseAdmin, id, options))) {
    return NextResponse.json({ error: 'Failed to save the answers' }, { status: 500 })
  }

  return NextResponse.json({ question })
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
    .from('intake_questions')
    .select('id')
    .eq('id', id)
    .eq('user_id', session.user.id)
    .single()

  if (!existing) {
    return NextResponse.json({ error: 'Question not found' }, { status: 404 })
  }

  const { error } = await supabaseAdmin
    .from('intake_questions')
    .delete()
    .eq('id', id)
    .eq('user_id', session.user.id)

  if (error) {
    console.error('Error deleting intake question:', error)
    return NextResponse.json({ error: 'Failed to delete question' }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
