import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The code to store on a booking or inquiry: the visitor's link code when it
 * is one of this owner's active links, otherwise null, so a made-up ref never
 * shows up in the owner's counts.
 */
export async function knownLinkCode(
  db: SupabaseClient,
  userId: string,
  code: string | undefined
): Promise<string | null> {
  if (!code) return null

  const { data, error } = await db
    .from('short_links')
    .select('code')
    .eq('user_id', userId)
    .eq('code', code)
    .eq('is_active', true)
    .maybeSingle()

  if (error) {
    console.error('Error looking up link code:', error)
    return null
  }
  return (data?.code as string | undefined) ?? null
}
