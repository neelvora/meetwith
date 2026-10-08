import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { supabaseAdmin } from '@/lib/supabase/server'
import { clientIp, linkDestination, openShortLink } from '@/lib/links/open'
import { normalizeLinkCode } from '@/lib/links/code'

export const dynamic = 'force-dynamic'

interface ShortLinkPageProps {
  params: Promise<{ code: string }>
}

export default async function ShortLinkPage({ params }: ShortLinkPageProps) {
  const { code } = await params

  if (!supabaseAdmin) {
    notFound()
  }

  const requestHeaders = await headers()
  const opened = await openShortLink(supabaseAdmin, code, {
    userAgent: requestHeaders.get('user-agent'),
    ip: clientIp(requestHeaders),
    now: new Date(),
  })

  const normalized = normalizeLinkCode(code)
  if (!opened || !normalized) {
    notFound()
  }

  redirect(linkDestination(opened, normalized))
}
