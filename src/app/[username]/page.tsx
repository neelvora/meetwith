import { notFound } from 'next/navigation'
import BookingClient from './BookingClient'
import { supabaseAdmin } from '@/lib/supabase/server'
import { loadIntakeQuestions } from '@/lib/intake/questions'
import { isLinkCode } from '@/lib/links/code'
import { displayName, loadBusinessName } from '@/lib/branding'

interface BookingPageProps {
  params: Promise<{ username: string }>
  searchParams: Promise<{ payment?: string; ref?: string | string[]; service?: string | string[] }>
}

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

// Anything else in ref is dropped before it reaches the analytics events
const REF_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

export default async function BookingPage({ params, searchParams }: BookingPageProps) {
  const { username } = await params
  const query = await searchParams
  const payment = firstParam(query.payment)
  const ref = firstParam(query.ref)?.trim()
  const linkRef = ref && REF_PATTERN.test(ref) ? ref : undefined
  const service = firstParam(query.service)?.trim() || undefined
  
  if (!supabaseAdmin) {
    // Fallback for when database is not configured
    notFound()
  }

  // Fetch user by username
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('id, name, username, image, welcome_message, brand_color')
    .eq('username', username)
    .single()

  if (!user) {
    notFound()
  }

  // Fetch user's active event types
  const { data: eventTypes } = await supabaseAdmin
    .from('event_types')
    .select('id, slug, name, description, duration_minutes, color, sort_index, location_type, location_value, is_paid, price_cents, currency, deliverable, delivery_time, monthly_fee_cents')
    .eq('user_id', user.id)
    .eq('is_active', true)
    .order('sort_index', { ascending: true })
    .order('created_at', { ascending: true })

  // Map to the format expected by BookingClient
  const mappedEventTypes = (eventTypes || []).map(et => ({
    id: et.id,
    slug: et.slug,
    name: et.name,
    description: et.description || '',
    duration: et.duration_minutes,
    color: et.color || 'violet',
    locationType: et.location_type || 'google_meet',
    locationValue: et.location_value || '',
    isPaid: et.is_paid === true && typeof et.price_cents === 'number',
    priceCents: et.is_paid === true && typeof et.price_cents === 'number' ? et.price_cents : null,
    currency: et.currency || 'usd',
    deliverable: et.deliverable || '',
    deliveryTime: et.delivery_time || '',
    monthlyFeeCents: et.is_paid === true && typeof et.monthly_fee_cents === 'number' ? et.monthly_fee_cents : null,
  }))

  // A question with no answers yet is a draft and is left off the page
  const questions = await loadIntakeQuestions(supabaseAdmin, user.id, { activeOnly: true })
  const intakeQuestions = (questions || [])
    .filter(q => q.options.length > 0)
    .map(q => ({
      id: q.id,
      prompt: q.prompt,
      options: q.options.map(o => ({
        id: o.id,
        label: o.label,
        eventTypeId: o.event_type_id,
        reason: o.reason,
      })),
    }))

  const businessName = await loadBusinessName(supabaseAdmin, user.id)

  const mappedUser = {
    name: displayName({ name: user.name, business_name: businessName }, username),
    businessName,
    username: user.username || username,
    image: user.image,
    welcomeMessage: user.welcome_message || 'Welcome! Please select a meeting type below to schedule a time with me.',
  }

  return (
    <BookingClient
      username={username}
      user={mappedUser}
      eventTypes={mappedEventTypes}
      intakeQuestions={intakeQuestions}
      initialServiceSlug={service}
      linkRef={linkRef}
      linkCode={linkRef && isLinkCode(linkRef) ? linkRef : undefined}
      notice={payment === 'cancelled' ? 'Your time was released and nothing was charged. Pick a time again when you are ready.' : undefined}
    />
  )
}
