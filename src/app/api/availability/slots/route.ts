import { NextRequest, NextResponse } from 'next/server'
import { computeAvailability, slotLookupProblem } from '@/lib/availability/computeSlots'
import { supabaseAdmin } from '@/lib/supabase/server'
import { getDefaultAvailabilityRules } from '@/lib/availability/defaults'
import { checkRateLimit, getClientId, RATE_LIMITS } from '@/lib/rateLimit'
import { fetchBookedPeriods, releaseExpiredHolds } from '@/lib/booking/holds'
import type { CalendarAccount, AvailabilityRule } from '@/types'

export async function GET(request: NextRequest) {
  // Rate limit public slot lookups
  const clientId = getClientId(request)
  const rateLimitResult = checkRateLimit(`slots:${clientId}`, RATE_LIMITS.slots)
  
  if (!rateLimitResult.success) {
    return NextResponse.json(
      { 
        error: 'Too many requests. Please try again later.',
        retryAfter: rateLimitResult.resetIn 
      },
      { 
        status: 429,
        headers: {
          'Retry-After': rateLimitResult.resetIn.toString(),
          'X-RateLimit-Remaining': rateLimitResult.remaining.toString(),
        }
      }
    )
  }

  const { searchParams } = new URL(request.url)
  const startParam = searchParams.get('start')
  const endParam = searchParams.get('end')
  const duration = Number(searchParams.get('duration') || '30')
  const username = searchParams.get('username')
  const eventTypeSlug = searchParams.get('eventType')

  // Default to next 7 days if no dates provided
  const start = startParam ? new Date(startParam) : new Date()
  const end = endParam
    ? new Date(endParam)
    : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)

  const problem = slotLookupProblem(duration, start, end)
  if (problem) {
    return NextResponse.json({ error: problem }, { status: 400 })
  }

  let calendarAccounts: CalendarAccount[] = []
  let availabilityRules: AvailabilityRule[] = []
  let timezone = 'America/Chicago'

  // If username provided, fetch that user's data (public booking page)
  let dailyLimit = 0
  let bufferTime = 0
  let minNotice = 4
  let eventBufferBefore = 0
  let eventBufferAfter = 0
  let existingBookings: Array<{ start_time: string; end_time: string }> = []
  let bookedPeriods: Array<{ start_time: string; end_time: string }> = []

  if (username && supabaseAdmin) {
    // Get user by username
    const { data: user } = await supabaseAdmin
      .from('users')
      .select('id, timezone')
      .eq('username', username)
      .single()

    if (user) {
      timezone = user.timezone || 'America/Chicago'
      
      // Get their calendar accounts
      const { data: accounts } = await supabaseAdmin
        .from('calendar_accounts')
        .select('*')
        .eq('user_id', user.id)
        .eq('include_in_availability', true)

      calendarAccounts = (accounts || []) as CalendarAccount[]

      // Get their availability rules
      const { data: rules } = await supabaseAdmin
        .from('availability_rules')
        .select('*')
        .eq('user_id', user.id)
        .eq('is_active', true)

      availabilityRules = (rules || []) as AvailabilityRule[]

      // Get user settings for daily limit, buffer time, etc.
      const { data: settings } = await supabaseAdmin
        .from('user_settings')
        .select('daily_limit, buffer_time, min_notice')
        .eq('user_id', user.id)
        .single()

      if (settings) {
        dailyLimit = settings.daily_limit || 0
        bufferTime = settings.buffer_time || 0
        minNotice = settings.min_notice || 4
      }

      // If event type slug provided, get its buffer settings
      if (eventTypeSlug) {
        const { data: eventType } = await supabaseAdmin
          .from('event_types')
          .select('buffer_before, buffer_after')
          .eq('user_id', user.id)
          .eq('slug', eventTypeSlug)
          .single()

        if (eventType) {
          eventBufferBefore = eventType.buffer_before || 0
          eventBufferAfter = eventType.buffer_after || 0
        }
      }

      // Times already booked or held for a payment in this range
      await releaseExpiredHolds(supabaseAdmin, user.id)
      bookedPeriods = await fetchBookedPeriods(supabaseAdmin, user.id, start, end)

      // If daily limit is set, fetch existing confirmed bookings in range
      if (dailyLimit > 0) {
        const { data: bookings } = await supabaseAdmin
          .from('bookings')
          .select('start_time, end_time')
          .eq('user_id', user.id)
          .eq('status', 'confirmed')
          .gte('start_time', start.toISOString())
          .lte('end_time', end.toISOString())

        existingBookings = bookings || []
      }
    }
  }

  // Default availability rules if none set (Mon-Fri 9am-5pm)
  if (availabilityRules.length === 0) {
    availabilityRules = getDefaultAvailabilityRules(username || 'default')
  }

  try {
    // Use event-specific buffers if set, otherwise fall back to global buffer
    const effectiveBufferBefore = eventBufferBefore > 0 ? eventBufferBefore : bufferTime
    const effectiveBufferAfter = eventBufferAfter > 0 ? eventBufferAfter : bufferTime

    const { slots, paused, reason } = await computeAvailability({
      userId: username || 'default',
      calendarAccounts,
      availabilityRules,
      timezone,
      dateRange: { start, end },
      slotDuration: duration,
      minNoticeHours: minNotice,
      bufferBefore: effectiveBufferBefore,
      bufferAfter: effectiveBufferAfter,
      dailyLimit,
      existingBookings,
      bookedPeriods,
    })

    // A calendar we could not read means no slot here can be trusted, so the
    // page gets the reason instead of an empty grid it would read as "busy"
    if (paused) {
      return NextResponse.json({
        slots: {},
        totalAvailable: 0,
        paused: true,
        reason,
        dateRange: {
          start: start.toISOString(),
          end: end.toISOString(),
        },
        duration,
      })
    }

    // Filter to only available slots
    const availableSlots = slots.filter((s) => s.available)

    // Group by date for easier consumption
    // Use timezone-aware date formatting to avoid UTC offset issues
    const groupedSlots: Record<string, { start: string; end: string }[]> = {}

    for (const slot of availableSlots) {
      // Get the date in the user's timezone, not UTC
      const localDate = new Date(slot.start.toLocaleString('en-US', { timeZone: timezone }))
      const year = localDate.getFullYear()
      const month = String(localDate.getMonth() + 1).padStart(2, '0')
      const day = String(localDate.getDate()).padStart(2, '0')
      const dateKey = `${year}-${month}-${day}`
      
      if (!groupedSlots[dateKey]) {
        groupedSlots[dateKey] = []
      }
      groupedSlots[dateKey].push({
        start: slot.start.toISOString(),
        end: slot.end.toISOString(),
      })
    }

    return NextResponse.json({
      slots: groupedSlots,
      totalAvailable: availableSlots.length,
      dateRange: {
        start: start.toISOString(),
        end: end.toISOString(),
      },
      duration,
    })
  } catch (error) {
    console.error('Error computing slots:', error)
    return NextResponse.json(
      { error: 'Failed to compute availability' },
      { status: 500 }
    )
  }
}
