import { randomInt } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

/** Names nobody can take: app routes and the owner's own names. */
export const RESERVED_USERNAMES = [
  'admin', 'api', 'auth', 'dashboard', 'settings', 'calendars',
  'availability', 'bookings', 'event-types', 'events', 'signin',
  'signup', 'login', 'logout', 'register', 'account', 'profile',
  'help', 'support', 'contact', 'about', 'pricing', 'terms',
  'privacy', 'blog', 'docs', 'ics', 'static', 'public', 'assets',
  'images', 'video', 'css', 'js', 'app', 'www', 'mail', 'ftp',
  'meetwith', 'neel', 'neelvora', 'nvllc'
]

export function isReservedUsername(username: string): boolean {
  return RESERVED_USERNAMES.includes(username.toLowerCase().trim())
}

/** What a username can be, wherever one is picked or made */
export const USERNAME_PATTERN = /^[a-z0-9_-]{3,30}$/

/**
 * The email's local part cut down to that pattern, with room left for four
 * digits. Null when too little of it is usable.
 */
function usernameBase(email: string): string | null {
  const base = email
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .slice(0, 26)
    .replace(/^-+|-+$/g, '')
  return base.length >= 3 ? base : null
}

/** That base, with four digits added when it is reserved or taken. Without one, user and four digits. */
export async function pickAvailableUsername(db: SupabaseClient, email: string): Promise<string> {
  const base = usernameBase(email)
  const stem = base ?? 'user'
  let candidate = base ?? `${stem}${randomInt(1000, 10000)}`

  for (let attempt = 0; attempt < 5; attempt++) {
    if (!isReservedUsername(candidate)) {
      const { data: taken } = await db
        .from('users')
        .select('id')
        .eq('username', candidate)
        .maybeSingle()
      if (!taken) return candidate
    }
    candidate = `${stem}${randomInt(1000, 10000)}`
  }

  return `${stem.slice(0, 22)}${randomInt(1000, 10000)}${randomInt(1000, 10000)}`
}
