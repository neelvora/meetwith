import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import QRCode from 'qrcode'
import { authOptions } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { shortUrl } from '@/lib/links/fields'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions)
  const { id } = await params

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
  }

  const { data: link } = await supabaseAdmin
    .from('short_links')
    .select('id, code')
    .eq('id', id)
    .eq('user_id', session.user.id)
    .maybeSingle()

  if (!link) {
    return NextResponse.json({ error: 'Link not found' }, { status: 404 })
  }

  const png = await QRCode.toBuffer(shortUrl(link.code as string), { type: 'png', width: 512, margin: 2 })

  const headers: Record<string, string> = {
    'Content-Type': 'image/png',
    'Cache-Control': 'private, max-age=3600',
  }
  if (request.nextUrl.searchParams.get('download') === '1') {
    headers['Content-Disposition'] = `attachment; filename="meetwith-${link.code}.png"`
  }

  return new NextResponse(new Uint8Array(png), { headers })
}
