import { describe, it, expect, vi, beforeEach } from 'vitest'
import { computeAvailability } from '@/lib/availability/computeSlots'
import { validateSlot } from '@/lib/availability/validateSlot'
import type { AvailabilityRule } from '@/types'

vi.mock('@/lib/calendar/googleClient', () => ({
  getFreeBusy: vi.fn().mockResolvedValue({ calendars: { primary: { busy: [] } } }),
}))

const rules: AvailabilityRule[] = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
  id: `rule-${weekday}`,
  user_id: 'host',
  name: 'Default',
  weekday,
  start_time: '00:00',
  end_time: '23:59',
  is_active: true,
  created_at: '',
}))

function slotAt(daysAhead: number, hour: number): { start: Date; end: Date } {
  const start = new Date()
  start.setDate(start.getDate() + daysAhead)
  start.setHours(hour, 0, 0, 0)
  return { start, end: new Date(start.getTime() + 30 * 60_000) }
}

describe('held and booked times', () => {
  beforeEach(() => vi.clearAllMocks())

  it('drops a held time from the offered slots', async () => {
    const held = slotAt(3, 10)
    const dayStart = new Date(held.start)
    dayStart.setHours(0, 0, 0, 0)
    const dayEnd = new Date(dayStart)
    dayEnd.setHours(23, 59, 59, 999)

    const withoutHold = await computeAvailability({
      userId: 'host',
      calendarAccounts: [],
      availabilityRules: rules,
      timezone: 'America/Chicago',
      dateRange: { start: dayStart, end: dayEnd },
      slotDuration: 30,
      minNoticeHours: 0,
    })
    const withHold = await computeAvailability({
      userId: 'host',
      calendarAccounts: [],
      availabilityRules: rules,
      timezone: 'America/Chicago',
      dateRange: { start: dayStart, end: dayEnd },
      slotDuration: 30,
      minNoticeHours: 0,
      bookedPeriods: [{ start_time: held.start.toISOString(), end_time: held.end.toISOString() }],
    })

    const offered = (result: typeof withHold) =>
      result.slots.filter((s) => s.available).map((s) => s.start.getTime())

    expect(offered(withoutHold)).toContain(held.start.getTime())
    expect(offered(withHold)).not.toContain(held.start.getTime())
    expect(offered(withHold).length).toBe(offered(withoutHold).length - 1)
  })

  it('refuses a booking on a held time and allows it once the hold is gone', async () => {
    const slot = slotAt(3, 14)
    const base = {
      slotStart: slot.start,
      slotEnd: slot.end,
      calendarAccounts: [],
      availabilityRules: rules,
      timezone: 'America/Chicago',
    }

    const blocked = await validateSlot({
      ...base,
      bookedPeriods: [{ id: 'held-1', start_time: slot.start.toISOString(), end_time: slot.end.toISOString() }],
    })
    expect(blocked.valid).toBe(false)
    expect(blocked.reason).toBe('This time slot is no longer available')

    const free = await validateSlot({ ...base, bookedPeriods: [] })
    expect(free.valid).toBe(true)
  })

  it('lets a booking keep its own time when rescheduling', async () => {
    const slot = slotAt(3, 15)
    const result = await validateSlot({
      slotStart: slot.start,
      slotEnd: slot.end,
      calendarAccounts: [],
      availabilityRules: rules,
      timezone: 'America/Chicago',
      excludeBookingId: 'mine',
      bookedPeriods: [{ id: 'mine', start_time: slot.start.toISOString(), end_time: slot.end.toISOString() }],
    })
    expect(result.valid).toBe(true)
  })
})
