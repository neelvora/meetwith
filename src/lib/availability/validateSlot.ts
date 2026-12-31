import type { AvailabilityRule, CalendarAccount } from '@/types'
import { getFreeBusy, type FreeBusyTimeSlot } from '../calendar/googleClient'
import { BOOKING_PAUSED_REASON } from './computeSlots'

export interface ValidateSlotParams {
  slotStart: Date
  slotEnd: Date
  calendarAccounts: CalendarAccount[]
  availabilityRules: AvailabilityRule[]
  timezone: string
  minNoticeHours?: number
  excludeBookingId?: string // For reschedule - exclude current booking from conflict check
  bookedPeriods?: Array<{ id: string; start_time: string; end_time: string }> // Times taken in our own records
}

export interface ValidationResult {
  valid: boolean
  reason?: string
}

/**
 * Validate that a specific time slot is still available for booking
 * This is called right before confirming a booking to prevent double-bookings
 */
export async function validateSlot({
  slotStart,
  slotEnd,
  calendarAccounts,
  availabilityRules,
  timezone,
  minNoticeHours = 0,
  excludeBookingId,
  bookedPeriods = [],
}: ValidateSlotParams): Promise<ValidationResult> {
  const now = new Date()

  // Check minimum notice period
  if (minNoticeHours > 0) {
    const minNoticeTime = new Date(now.getTime() + minNoticeHours * 60 * 60 * 1000)
    if (slotStart < minNoticeTime) {
      return {
        valid: false,
        reason: `Bookings require at least ${minNoticeHours} hour(s) notice`,
      }
    }
  }

  // Check if slot is in the past
  if (slotStart < now) {
    return {
      valid: false,
      reason: 'This time slot is in the past',
    }
  }

  if (slotEnd <= slotStart) {
    return {
      valid: false,
      reason: 'End time must be after start time',
    }
  }

  // Check if slot falls within user's availability rules. The slot is measured
  // from its start, so one that runs past midnight or across days is outside.
  const dayOfWeek = getDayOfWeekInTimezone(slotStart, timezone)
  const slotStartMinute = toMinutes(getTimeStringInTimezone(slotStart, timezone))
  const slotLengthMinutes = (slotEnd.getTime() - slotStart.getTime()) / 60000

  const applicableRule = availabilityRules.find(
    (rule) => rule.weekday === dayOfWeek && rule.is_active
  )

  if (!applicableRule) {
    return {
      valid: false,
      reason: 'This day is not available for bookings',
    }
  }

  // Check if slot is within the rule's time range. The end is also read off
  // the clock, which jumps an hour ahead on the night the clocks go forward.
  const ruleEndMinute = toMinutes(applicableRule.end_time)
  if (
    slotStartMinute < toMinutes(applicableRule.start_time) ||
    slotStartMinute + slotLengthMinutes > ruleEndMinute ||
    toMinutes(getTimeStringInTimezone(slotEnd, timezone)) > ruleEndMinute
  ) {
    return {
      valid: false,
      reason: 'This time is outside of available hours',
    }
  }

  // Check for calendar conflicts. A calendar we cannot read is not a free
  // calendar, so the booking is refused rather than confirmed blind.
  const { busy: busyPeriods, unreadable } = await getBusyPeriods(
    calendarAccounts,
    slotStart,
    slotEnd
  )

  if (unreadable) {
    return {
      valid: false,
      reason: BOOKING_PAUSED_REASON,
    }
  }

  if (isSlotBusy(slotStart, slotEnd, busyPeriods)) {
    return {
      valid: false,
      reason: 'This time slot is no longer available',
    }
  }

  // Our own records: a booking already confirmed, or a time held while its
  // payment goes through, is taken even before a calendar event exists
  const taken = bookedPeriods
    .filter((period) => period.id !== excludeBookingId)
    .map((period) => ({ start: period.start_time, end: period.end_time }))

  if (isSlotBusy(slotStart, slotEnd, taken)) {
    return {
      valid: false,
      reason: 'This time slot is no longer available',
    }
  }

  return { valid: true }
}

/**
 * Get the day of week (0=Sunday, 6=Saturday) for a date in a specific timezone
 */
function getDayOfWeekInTimezone(date: Date, timezone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
  })
  const dayName = formatter.format(date)
  const dayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  }
  return dayMap[dayName] ?? 0
}

/**
 * Get a HH:MM time string for a date in a specific timezone
 */
function getTimeStringInTimezone(date: Date, timezone: string): string {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = formatter.formatToParts(date)
  const hour = parts.find((p) => p.type === 'hour')?.value || '00'
  const minute = parts.find((p) => p.type === 'minute')?.value || '00'
  return `${hour}:${minute}`
}

/** Minutes past midnight for a HH:MM time */
function toMinutes(time: string): number {
  const [hour, minute] = time.split(':').map(Number)
  return hour * 60 + (minute || 0)
}

/**
 * Get busy periods from calendars for the slot's time range
 *
 * Mirrors the lookup in computeSlots: a disconnected account or a failed read
 * makes the lookup unreadable, because contributing nothing reads as free.
 * Every account is still read so each dead one gets recorded.
 */
async function getBusyPeriods(
  accounts: CalendarAccount[],
  start: Date,
  end: Date
): Promise<{ busy: FreeBusyTimeSlot[]; unreadable: boolean }> {
  const allBusy: FreeBusyTimeSlot[] = []
  let unreadable = false

  for (const account of accounts) {
    if (!account.include_in_availability) continue

    if (account.disconnected_at) {
      unreadable = true
      continue
    }

    const calendarId = account.calendar_id || 'primary'
    const freeBusy = await getFreeBusy(account, [calendarId], start, end)

    if (!freeBusy?.calendars) {
      unreadable = true
      continue
    }

    for (const calData of Object.values(freeBusy.calendars)) {
      if (calData.errors && calData.errors.length > 0) {
        unreadable = true
      } else if (calData.busy) {
        allBusy.push(...calData.busy)
      }
    }
  }

  return { busy: unreadable ? [] : allBusy, unreadable }
}

/**
 * Check if a slot overlaps with any busy period
 */
function isSlotBusy(
  slotStart: Date,
  slotEnd: Date,
  busyPeriods: FreeBusyTimeSlot[]
): boolean {
  const start = slotStart.getTime()
  const end = slotEnd.getTime()

  for (const busy of busyPeriods) {
    const busyStart = new Date(busy.start).getTime()
    const busyEnd = new Date(busy.end).getTime()

    // Check for any overlap
    if (start < busyEnd && end > busyStart) {
      return true
    }
  }

  return false
}
