import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { readServiceFields } from '@/lib/booking/serviceFields'

export async function GET() {
  const session = await getServerSession(authOptions)

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ eventTypes: [] })
  }

  const { data: eventTypes, error } = await supabaseAdmin
    .from('event_types')
    .select('*')
    .eq('user_id', session.user.id)
    .order('sort_index', { ascending: true })
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Error fetching event types:', error)
    return NextResponse.json({ eventTypes: [] })
  }

  // Map duration_minutes to duration for client compatibility
  const mappedEventTypes = (eventTypes || []).map(et => ({
    ...et,
    duration: et.duration_minutes,
  }))

  return NextResponse.json({ eventTypes: mappedEventTypes })
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
  }

  const body = await request.json()
  const { name, slug, duration, color, description, is_active, location_type, location_value, buffer_before, buffer_after } = body

  // Validate required fields
  if (!name || !slug || !duration) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  }

  // Check if slug already exists for this user
  const { data: existing } = await supabaseAdmin
    .from('event_types')
    .select('id')
    .eq('user_id', session.user.id)
    .eq('slug', slug)
    .single()

  if (existing) {
    return NextResponse.json({ error: 'An event type with this URL already exists' }, { status: 400 })
  }

  const service = readServiceFields(body)
  if (service.error || !service.fields) {
    return NextResponse.json({ error: service.error }, { status: 400 })
  }

  const { data: eventType, error } = await supabaseAdmin
    .from('event_types')
    .insert({
      user_id: session.user.id,
      name,
      slug,
      duration_minutes: duration,
      color: color || 'violet',
      description: description || '',
      is_active: is_active !== false,
      location_type: location_type || 'google_meet',
      location_value: location_value || null,
      buffer_before: buffer_before || 0,
      buffer_after: buffer_after || 0,
      ...service.fields,
    })
    .select()
    .single()

  if (error) {
    console.error('Error creating event type:', error)
    return NextResponse.json({ error: 'Failed to create event type' }, { status: 500 })
  }

  return NextResponse.json({ eventType: { ...eventType, duration: eventType.duration_minutes } })
}

export async function PATCH(request: NextRequest) {
  const session = await getServerSession(authOptions)

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
  }

  const body = await request.json()
  const { order } = body

  if (!order || !Array.isArray(order)) {
    return NextResponse.json({ error: 'Invalid order data' }, { status: 400 })
  }

  // Update sort_index for each event type
  const updates = order.map(({ id, sort_index }: { id: string; sort_index: number }) =>
    supabaseAdmin!
      .from('event_types')
      .update({ sort_index })
      .eq('id', id)
      .eq('user_id', session.user.id)
  )

  try {
    await Promise.all(updates)
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error updating event type order:', error)
    return NextResponse.json({ error: 'Failed to update order' }, { status: 500 })
  }
}
