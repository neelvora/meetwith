const DEFAULT_CALLBACK_URL = '/dashboard'
const PARSE_BASE = 'http://callback.invalid'

/**
 * Where to go after signing in. Only a path on this site is allowed, so a
 * link cannot send someone to another site or run a javascript: URL.
 */
export function safeCallbackUrl(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) {
    return DEFAULT_CALLBACK_URL
  }

  try {
    // Parsed the way the browser will: tabs and newlines dropped, \ read as /, dot segments resolved
    const url = new URL(raw, PARSE_BASE)
    const path = `${url.pathname}${url.search}${url.hash}`
    if (url.origin !== PARSE_BASE || path.startsWith('//')) return DEFAULT_CALLBACK_URL
    return path
  } catch {
    return DEFAULT_CALLBACK_URL
  }
}
