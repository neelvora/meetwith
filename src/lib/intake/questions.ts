import type { SupabaseClient } from '@supabase/supabase-js'

export const MAX_PROMPT_LENGTH = 200
export const MAX_LABEL_LENGTH = 80
export const MAX_REASON_LENGTH = 200
export const MAX_OPTIONS_PER_QUESTION = 10
export const MAX_QUESTIONS = 10

export interface IntakeOptionRow {
  id: string
  question_id: string
  label: string
  event_type_id: string | null
  reason: string | null
  sort_index: number
}

export interface IntakeQuestionRow {
  id: string
  user_id: string
  prompt: string
  sort_index: number
  is_active: boolean
  options: IntakeOptionRow[]
}

export interface IntakeOptionFields {
  label: string
  event_type_id: string | null
  reason: string | null
}

export interface IntakeQuestionFields {
  prompt: string
  is_active: boolean
  options: IntakeOptionFields[]
}

export interface IntakeQuestionResult {
  fields?: IntakeQuestionFields
  error?: string
}

/**
 * Read a question and its full option list from a save request. A question
 * may be saved with no options yet, so an owner can draft it; the booking
 * page leaves such a question out.
 */
export function readIntakeQuestion(body: unknown): IntakeQuestionResult {
  if (!body || typeof body !== 'object') return { error: 'Invalid request body' }
  const data = body as Record<string, unknown>

  if (typeof data.prompt !== 'string' || data.prompt.trim() === '') {
    return { error: 'Enter the question' }
  }
  const prompt = data.prompt.trim()
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return { error: `The question must be ${MAX_PROMPT_LENGTH} characters or fewer` }
  }

  const rawOptions = data.options === undefined || data.options === null ? [] : data.options
  if (!Array.isArray(rawOptions)) return { error: 'Options must be a list' }
  if (rawOptions.length > MAX_OPTIONS_PER_QUESTION) {
    return { error: `A question can have at most ${MAX_OPTIONS_PER_QUESTION} answers` }
  }

  const options: IntakeOptionFields[] = []
  for (const [index, raw] of rawOptions.entries()) {
    const number = index + 1
    if (!raw || typeof raw !== 'object') return { error: `Answer ${number} is not valid` }
    const option = raw as Record<string, unknown>

    if (typeof option.label !== 'string' || option.label.trim() === '') {
      return { error: `Answer ${number} needs a label` }
    }
    const label = option.label.trim()
    if (label.length > MAX_LABEL_LENGTH) {
      return { error: `Answer ${number} must be ${MAX_LABEL_LENGTH} characters or fewer` }
    }

    let reason: string | null = null
    if (option.reason !== undefined && option.reason !== null) {
      if (typeof option.reason !== 'string') return { error: `The reason for answer ${number} must be text` }
      reason = option.reason.trim() || null
      if (reason && reason.length > MAX_REASON_LENGTH) {
        return { error: `The reason for answer ${number} must be ${MAX_REASON_LENGTH} characters or fewer` }
      }
    }

    let eventTypeId: string | null = null
    if (option.event_type_id !== undefined && option.event_type_id !== null && option.event_type_id !== '') {
      if (typeof option.event_type_id !== 'string') return { error: `Answer ${number} suggests an unknown service` }
      eventTypeId = option.event_type_id
    }

    options.push({ label, event_type_id: eventTypeId, reason })
  }

  return { fields: { prompt, is_active: data.is_active !== false, options } }
}

/**
 * True when every service the options point at belongs to this owner.
 */
export async function ownsEventTypes(
  db: SupabaseClient,
  userId: string,
  options: IntakeOptionFields[]
): Promise<boolean> {
  const ids = [...new Set(options.map((o) => o.event_type_id).filter((id): id is string => Boolean(id)))]
  if (ids.length === 0) return true

  const { data, error } = await db.from('event_types').select('id').eq('user_id', userId).in('id', ids)
  if (error || !data) return false
  return data.length === ids.length
}

/**
 * Replace a question's options with the given list, in that order. The new
 * options go in before the old ones come out, so a failed save leaves the
 * question with the options it had.
 */
export async function replaceOptions(
  db: SupabaseClient,
  questionId: string,
  options: IntakeOptionFields[]
): Promise<boolean> {
  const { data: previous, error: readError } = await db
    .from('intake_options')
    .select('id')
    .eq('question_id', questionId)
  if (readError) {
    console.error('Error reading intake options:', readError)
    return false
  }

  let addedIds: string[] = []
  if (options.length > 0) {
    const { data: added, error } = await db
      .from('intake_options')
      .insert(options.map((option, index) => ({ ...option, question_id: questionId, sort_index: index })))
      .select('id')
    if (error) {
      console.error('Error saving intake options:', error)
      return false
    }
    addedIds = ((added || []) as { id: string }[]).map((row) => row.id)
  }

  const previousIds = ((previous || []) as { id: string }[]).map((row) => row.id)
  if (previousIds.length === 0) return true

  const { error: deleteError } = await db.from('intake_options').delete().in('id', previousIds)
  if (deleteError) {
    console.error('Error clearing intake options:', deleteError)
    if (addedIds.length > 0) await db.from('intake_options').delete().in('id', addedIds)
    return false
  }
  return true
}

/**
 * An owner's questions in order, each with its options in order.
 */
export async function loadIntakeQuestions(
  db: SupabaseClient,
  userId: string,
  { activeOnly = false }: { activeOnly?: boolean } = {}
): Promise<IntakeQuestionRow[] | null> {
  let query = db
    .from('intake_questions')
    .select('id, user_id, prompt, sort_index, is_active')
    .eq('user_id', userId)
  if (activeOnly) query = query.eq('is_active', true)

  const { data: questions, error } = await query
    .order('sort_index', { ascending: true })
    .order('created_at', { ascending: true })

  if (error) {
    console.error('Error fetching intake questions:', error)
    return null
  }
  if (!questions || questions.length === 0) return []

  const { data: options, error: optionsError } = await db
    .from('intake_options')
    .select('id, question_id, label, event_type_id, reason, sort_index')
    .in('question_id', questions.map((q) => q.id))
    .order('sort_index', { ascending: true })

  if (optionsError) {
    console.error('Error fetching intake options:', optionsError)
    return null
  }

  return questions.map((question) => ({
    ...(question as Omit<IntakeQuestionRow, 'options'>),
    options: ((options || []) as IntakeOptionRow[]).filter((option) => option.question_id === question.id),
  }))
}
