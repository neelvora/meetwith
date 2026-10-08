import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import {
  loadIntakeQuestions,
  MAX_QUESTIONS,
  ownsEventTypes,
  readIntakeQuestion,
  replaceOptions,
} from '@/lib/intake/questions'

export async function GET() {
  const session = await getServerSession(authOptions)

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ questions: [] })
  }

  const questions = await loadIntakeQuestions(supabaseAdmin, session.user.id)
  if (!questions) {
    return NextResponse.json({ error: 'Failed to load questions' }, { status: 500 })
  }

  return NextResponse.json({ questions })
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)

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

  if (!(await ownsEventTypes(supabaseAdmin, session.user.id, options))) {
    return NextResponse.json({ error: 'An answer suggests a service that is not yours' }, { status: 400 })
  }

  const { data: existing } = await supabaseAdmin
    .from('intake_questions')
    .select('id, sort_index')
    .eq('user_id', session.user.id)

  const count = existing?.length || 0
  if (count >= MAX_QUESTIONS) {
    return NextResponse.json({ error: `You can have at most ${MAX_QUESTIONS} questions` }, { status: 400 })
  }

  const nextSortIndex = (existing || []).reduce((max, row) => Math.max(max, (row.sort_index as number) + 1), 0)

  const { data: question, error } = await supabaseAdmin
    .from('intake_questions')
    .insert({ user_id: session.user.id, prompt, is_active, sort_index: nextSortIndex })
    .select('id, user_id, prompt, sort_index, is_active')
    .single()

  if (error || !question) {
    console.error('Error creating intake question:', error)
    return NextResponse.json({ error: 'Failed to create question' }, { status: 500 })
  }

  if (!(await replaceOptions(supabaseAdmin, question.id, options))) {
    await supabaseAdmin.from('intake_questions').delete().eq('id', question.id)
    return NextResponse.json({ error: 'Failed to create question' }, { status: 500 })
  }

  return NextResponse.json({ question })
}

export async function PATCH(request: NextRequest) {
  const session = await getServerSession(authOptions)

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
  }

  const body = await request.json().catch(() => null)
  const order = body?.order

  const valid =
    Array.isArray(order) &&
    order.every(
      (item: unknown) =>
        !!item &&
        typeof (item as { id?: unknown }).id === 'string' &&
        Number.isInteger((item as { sort_index?: unknown }).sort_index) &&
        ((item as { sort_index: number }).sort_index >= 0)
    )
  if (!valid) {
    return NextResponse.json({ error: 'Invalid order data' }, { status: 400 })
  }

  const updates = (order as { id: string; sort_index: number }[]).map(({ id, sort_index }) =>
    supabaseAdmin!
      .from('intake_questions')
      .update({ sort_index })
      .eq('id', id)
      .eq('user_id', session.user.id)
  )

  try {
    const results = await Promise.all(updates)
    const failed = results.find((result) => result.error)
    if (failed) throw failed.error
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error updating intake question order:', error)
    return NextResponse.json({ error: 'Failed to update order' }, { status: 500 })
  }
}
