import { notFound, redirect } from 'next/navigation'
import { supabaseAdmin } from '@/lib/supabase/server'

interface ServiceLinkProps {
  params: Promise<{ username: string; slug: string }>
  searchParams: Promise<{ ref?: string | string[] }>
}

/**
 * The per-service link the dashboard hands out. The booking page already
 * opens one service's times from ?service=, so this only sends the visitor
 * there.
 */
export default async function ServiceLinkPage({ params, searchParams }: ServiceLinkProps) {
  const { username, slug } = await params
  const query = await searchParams
  const ref = Array.isArray(query.ref) ? query.ref[0] : query.ref

  if (!supabaseAdmin) {
    notFound()
  }

  const { data: user } = await supabaseAdmin
    .from('users')
    .select('id, username')
    .eq('username', username)
    .maybeSingle()

  if (!user) {
    notFound()
  }

  const { data: eventType } = await supabaseAdmin
    .from('event_types')
    .select('id, slug')
    .eq('user_id', user.id)
    .eq('slug', slug)
    .eq('is_active', true)
    .maybeSingle()

  if (!eventType) {
    notFound()
  }

  const target = new URLSearchParams({ service: eventType.slug })
  if (ref) target.set('ref', ref)
  redirect(`/${encodeURIComponent(username)}?${target.toString()}`)
}
