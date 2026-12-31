const DEFAULT_CALLBACK_URL = '/dashboard'
const PARSE_BASE = 'http://callback.invalid'

function pageOrigin(): string | undefined {
  return typeof window === 'undefined' ? undefined : window.location.origin
}

/** A full URL on this site becomes its path. Anything else comes back as it was. */
function sameSitePath(raw: string, siteOrigin: string | undefined): string {
  if (!siteOrigin) return raw
  try {
    const url = new URL(raw)
    return url.origin === siteOrigin ? `${url.pathname}${url.search}${url.hash}` : raw
  } catch {
    return raw
  }
}

/**
 * Where to go after signing in. Only a path on this site is allowed, so a
 * link cannot send someone to another site or run a javascript: URL.
 */
export function safeCallbackUrl(raw: string | null | undefined, siteOrigin: string | undefined = pageOrigin()): string {
  const candidate = raw ? sameSitePath(raw, siteOrigin) : raw
  if (!candidate || !candidate.startsWith('/') || candidate.startsWith('//') || candidate.startsWith('/\\')) {
    return DEFAULT_CALLBACK_URL
  }

  try {
    // Parsed the way the browser will: tabs and newlines dropped, \ read as /, dot segments resolved
    const url = new URL(candidate, PARSE_BASE)
    const path = `${url.pathname}${url.search}${url.hash}`
    if (url.origin !== PARSE_BASE || path.startsWith('//')) return DEFAULT_CALLBACK_URL
    return path
  } catch {
    return DEFAULT_CALLBACK_URL
  }
}
