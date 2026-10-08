import type { SupabaseClient } from '@supabase/supabase-js'

/** Used when EMAIL_FROM is not set. */
export const DEFAULT_FROM = 'MeetWith <bookings@meetwith.dev>'

export const MAX_BUSINESS_NAME_LENGTH = 80

/** The business name when the owner set one, else their name, else the fallback. */
export function displayName(
  user: { name?: string | null; business_name?: string | null },
  fallback: string
): string {
  return user.business_name?.trim() || user.name?.trim() || fallback
}

function addressOf(from: string): string | null {
  const bracketed = /<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/.exec(from)
  if (bracketed) return bracketed[1]
  return /^[^\s<>@]+@[^\s<>@]+$/.test(from) ? from : null
}

function headerName(name: string): string {
  const clean = name.replace(/[\r\n"<>\\]/g, '').trim()
  return /[,;:()[\]@.]/.test(clean) ? `"${clean}"` : clean
}

/**
 * The From header for booking and inquiry mail. EMAIL_FROM is
 * "Name <address@domain>" or a bare address; when it is unset or holds no
 * address, DEFAULT_FROM is used. With a business name, the address is kept
 * and the name is replaced by the business name.
 */
export function senderFor(businessName?: string | null): string {
  const env = process.env.EMAIL_FROM?.trim()
  const configured = env && addressOf(env) ? env : DEFAULT_FROM
  const address = addressOf(configured) as string
  const name = businessName ? headerName(businessName) : ''
  if (!name) return configured
  return `${name} <${address}>`
}

/**
 * The owner's business name, or null. Read on its own and never throws, so a
 * database that does not have the column yet still loads the page and sends
 * the mail under the owner's name.
 */
export async function loadBusinessName(db: SupabaseClient, userId: string): Promise<string | null> {
  try {
    const { data, error } = await db
      .from('users')
      .select('business_name')
      .eq('id', userId)
      .maybeSingle()
    if (error || !data) return null
    const value = (data as { business_name?: string | null }).business_name
    return typeof value === 'string' && value.trim() ? value.trim() : null
  } catch {
    return null
  }
}
