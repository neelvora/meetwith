import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import EventTypesClient from './EventTypesClient'

export default async function EventTypesPage() {
  const session = await getServerSession(authOptions)
  
  if (!session) {
    redirect('/auth/signin')
  }

  let username: string | null = null
  if (supabaseAdmin && session.user?.id) {
    const { data: user } = await supabaseAdmin
      .from('users')
      .select('username')
      .eq('id', session.user.id)
      .maybeSingle()
    username = user?.username || null
  }
  username = username || session.user?.email?.split('@')[0] || 'you'

  return <EventTypesClient username={username} />
}
