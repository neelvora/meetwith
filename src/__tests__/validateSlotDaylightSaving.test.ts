import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { AvailabilityRule } from '@/types'

vi.mock('@/lib/calendar/googleClient', () => ({ getFreeBusy: vi.fn() }))

import { validateSlot } from '@/lib/availability/validateSlot'

const rule = (weekday: number, start_time: string, end_time: string): AvailabilityRule => ({
  id: 'r', user_id: 'h', name: 'Default', weekday, start_time, end_time, is_active: true, created_at: '',
})

// Sunday 2027-03-14 is the night Chicago's clocks jump from 02:00 to 03:00
const SPRING_FORWARD_NIGHT = [rule(0, '00:00', '03:00')]

const check = (start: string, end: string, rules = SPRING_FORWARD_NIGHT) =>
  validateSlot({
    slotStart: new Date(start),
    slotEnd: new Date(end),
    calendarAccounts: [],
    availabilityRules: rules,
    timezone: 'America/Chicago',
  })

describe('available hours on the night the clocks go forward', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-03-01T12:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('refuses 01:30 to 03:30 local in a window that ends at 03:00', async () => {
    expect((await check('2027-03-14T07:30:00Z', '2027-03-14T08:30:00Z')).valid).toBe(false)
  })

  it('refuses 01:00 to 04:00 local in a window that ends at 03:00', async () => {
    expect((await check('2027-03-14T07:00:00Z', '2027-03-14T09:00:00Z')).valid).toBe(false)
  })

  it('still takes 01:00 to 01:30 local', async () => {
    expect(await check('2027-03-14T07:00:00Z', '2027-03-14T07:30:00Z')).toEqual({ valid: true })
  })

  it('still takes 01:30 to 03:00 local, which is 30 real minutes', async () => {
    expect(await check('2027-03-14T07:30:00Z', '2027-03-14T08:00:00Z')).toEqual({ valid: true })
  })

  it('still refuses a slot that runs past midnight', async () => {
    expect((await check('2027-03-08T05:30:00Z', '2027-03-08T06:30:00Z', [rule(0, '09:00', '24:00')])).valid).toBe(false)
  })

  it('still takes a slot ending exactly at midnight in a window to 24:00', async () => {
    expect(await check('2027-03-08T05:30:00Z', '2027-03-08T06:00:00Z', [rule(0, '09:00', '24:00')])).toEqual({ valid: true })
  })

  it('still takes 10:00 to 10:30 on an ordinary weekday', async () => {
    expect(await check('2027-03-15T15:00:00Z', '2027-03-15T15:30:00Z', [rule(1, '09:00', '17:00')])).toEqual({ valid: true })
  })
})
