import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import InquiriesClient, { type Inquiry } from './InquiriesClient'

export default async function InquiriesPage() {
  const session = await getServerSession(authOptions)

  if (!session) {
    redirect('/auth/signin')
  }

  if (!supabaseAdmin) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <h1 className="text-2xl font-bold text-white">Inquiries</h1>
        <p className="text-gray-400 mt-2">Database not configured</p>
      </div>
    )
  }

  const { data: user } = await supabaseAdmin
    .from('users')
    .select('id, timezone')
    .eq('email', session.user?.email)
    .single()

  if (!user) {
    redirect('/auth/signin')
  }

  const { data: inquiries, error } = await supabaseAdmin
    .from('inquiries')
    .select(`
      id,
      name,
      email,
      phone,
      contact_preference,
      message,
      intake_answers,
      status,
      created_at,
      event_types (
        id,
        name
      )
    `)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(200)

  // Shown as an empty list rather than a crash, for example before the
  // inquiries migration has run
  if (error) {
    console.error('Error loading inquiries:', error)
  }

  const mappedInquiries: Inquiry[] = (inquiries || []).map(i => {
    const eventType = Array.isArray(i.event_types) ? i.event_types[0] : i.event_types
    return {
      id: i.id,
      name: i.name,
      email: i.email,
      phone: i.phone,
      contactPreference: i.contact_preference as Inquiry['contactPreference'],
      message: i.message,
      intakeAnswers: Array.isArray(i.intake_answers)
        ? (i.intake_answers as Array<{ question?: unknown; answer?: unknown }>)
            .filter(a => typeof a?.question === 'string' && typeof a?.answer === 'string')
            .map(a => ({ question: a.question as string, answer: a.answer as string }))
        : null,
      status: i.status as Inquiry['status'],
      createdAt: i.created_at,
      serviceName: eventType?.name ?? null,
    }
  })

  return <InquiriesClient inquiries={mappedInquiries} timezone={user.timezone || 'America/Chicago'} />
}
