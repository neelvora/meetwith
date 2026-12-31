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

/** The email's local part, with four digits added when that name is reserved or taken. */
export async function pickAvailableUsername(db: SupabaseClient, email: string): Promise<string> {
  const base = email.split('@')[0].toLowerCase().trim()
  let candidate = base

  for (let attempt = 0; attempt < 5; attempt++) {
    if (!isReservedUsername(candidate)) {
      const { data: taken } = await db
        .from('users')
        .select('id')
        .eq('username', candidate)
        .maybeSingle()
      if (!taken) return candidate
    }
    candidate = `${base}${randomInt(1000, 10000)}`
  }

  return `${base}${randomInt(1000, 10000)}${randomInt(1000, 10000)}`
}
