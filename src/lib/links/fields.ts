import { appBaseUrl } from '@/lib/baseUrl'

export const MAX_LABEL_LENGTH = 80

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function shortUrl(code: string): string {
  return `${appBaseUrl()}/l/${code}`
}

export function readLabel(value: unknown): { label?: string; error?: string } {
  const label = typeof value === 'string' ? value.trim() : ''
  if (!label) return { error: 'Give the link a name, such as the card or campaign it is for' }
  if (label.length > MAX_LABEL_LENGTH) return { error: `Keep the name to ${MAX_LABEL_LENGTH} characters or fewer` }
  return { label }
}

/** A service id, or null for a link that opens the questions. */
export function readEventTypeId(value: unknown): { eventTypeId?: string | null; error?: string } {
  if (value === undefined || value === null || value === '') return { eventTypeId: null }
  if (typeof value !== 'string' || !UUID_REGEX.test(value)) return { error: 'That service could not be found' }
  return { eventTypeId: value }
}
