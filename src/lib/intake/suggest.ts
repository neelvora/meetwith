/**
 * The option a visitor picked for one intake question, as the booking page
 * holds it. eventTypeId is the service the owner mapped that option to, if any.
 */
export interface ChosenOption {
  id?: string
  label: string
  eventTypeId: string | null
  reason?: string | null
}

export interface SuggestableService {
  id: string
  isActive?: boolean
}

export interface ServiceSuggestion<T extends SuggestableService> {
  eventType: T
  reason: string
  option: ChosenOption
}

/**
 * Pick one service from the visitor's answers, given in question order.
 *
 * Each chosen option that maps to an active service is one vote for it. The
 * most votes wins, and a tie goes to the service picked by the earliest
 * question. The reason shown is the owner's sentence on the deciding option
 * (the earliest one that voted for the winner), or the visitor's own answer
 * quoted back when the owner left it blank. Null when nothing maps.
 */
export function suggestService<T extends SuggestableService>(
  answers: ChosenOption[],
  eventTypes: T[]
): ServiceSuggestion<T> | null {
  const active = new Map<string, T>()
  for (const eventType of eventTypes) {
    if (eventType.isActive !== false) active.set(eventType.id, eventType)
  }

  const tally = new Map<string, { votes: number; first: number }>()
  answers.forEach((answer, index) => {
    if (!answer.eventTypeId || !active.has(answer.eventTypeId)) return
    const entry = tally.get(answer.eventTypeId)
    if (entry) entry.votes++
    else tally.set(answer.eventTypeId, { votes: 1, first: index })
  })

  let winnerId: string | null = null
  let best: { votes: number; first: number } | null = null
  for (const [id, entry] of tally) {
    if (!best || entry.votes > best.votes || (entry.votes === best.votes && entry.first < best.first)) {
      winnerId = id
      best = entry
    }
  }

  if (!winnerId || !best) return null

  const option = answers[best.first]
  const reason = option.reason?.trim() || `You said "${option.label}".`
  return { eventType: active.get(winnerId) as T, reason, option }
}
