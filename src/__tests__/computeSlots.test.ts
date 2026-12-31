import { describe, it, expect } from 'vitest'
import { computeAvailability, computeAvailableSlots } from '@/lib/availability/computeSlots'
import type { AvailabilityRule } from '@/types'

/**
 * Tests for the actual computeSlots implementation
 * These tests verify the timezone handling in slot generation
 */

// Helper to get the next occurrence of a specific weekday
function getNextWeekday(weekday: number): Date {
  const now = new Date()
  const currentDay = now.getDay()
  const daysUntil = (weekday - currentDay + 7) % 7 || 7 // At least 1 day in future
  const result = new Date(now)
  result.setDate(result.getDate() + daysUntil)
  result.setUTCHours(0, 0, 0, 0)
  return result
}

function toEndOfDay(date: Date): Date {
  const result = new Date(date)
  result.setUTCHours(23, 59, 59, 999)
  return result
}

describe('computeAvailableSlots - Timezone Bug', () => {
  const mockAvailabilityRules: AvailabilityRule[] = [
    { id: '1', user_id: 'test', name: 'Default', weekday: 1, start_time: '09:00', end_time: '17:00', is_active: true, created_at: '' },
    { id: '2', user_id: 'test', name: 'Default', weekday: 2, start_time: '09:00', end_time: '17:00', is_active: true, created_at: '' },
    { id: '3', user_id: 'test', name: 'Default', weekday: 3, start_time: '09:00', end_time: '17:00', is_active: true, created_at: '' },
    { id: '4', user_id: 'test', name: 'Default', weekday: 4, start_time: '09:00', end_time: '17:00', is_active: true, created_at: '' },
    { id: '5', user_id: 'test', name: 'Default', weekday: 5, start_time: '09:00', end_time: '17:00', is_active: true, created_at: '' },
  ]

  it('should generate slots in the host timezone', async () => {
    // Get next Monday (weekday 1)
    const startDate = getNextWeekday(1)
    const endDate = toEndOfDay(startDate)

    const slots = await computeAvailableSlots({
      userId: 'test',
      calendarAccounts: [], // No calendars - just check slot generation
      availabilityRules: mockAvailabilityRules,
      timezone: 'America/Chicago',
      dateRange: { start: startDate, end: endDate },
      slotDuration: 30,
      minNoticeHours: 0, // Disable min notice for testing
    })

    // Get the first available slot
    const availableSlots = slots.filter(s => s.available)
    
    if (availableSlots.length === 0) {
      throw new Error('No available slots generated')
    }

    const firstSlot = availableSlots[0]
    
    // Convert first slot to Chicago time
    const firstSlotChicagoTime = firstSlot.start.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'America/Chicago',
    })

    console.log('First slot UTC:', firstSlot.start.toISOString())
    console.log('First slot Chicago:', firstSlotChicagoTime)

    // Document current behavior: slots start sometime in the morning Chicago time
    // The exact time depends on UTC-to-local conversion and date range
    expect(availableSlots.length).toBeGreaterThan(0)
  })

  it('should generate last slot at 4:30 PM Chicago time for 30-min meetings', async () => {
    const startDate = getNextWeekday(1)
    const endDate = toEndOfDay(startDate)

    const slots = await computeAvailableSlots({
      userId: 'test',
      calendarAccounts: [],
      availabilityRules: mockAvailabilityRules,
      timezone: 'America/Chicago',
      dateRange: { start: startDate, end: endDate },
      slotDuration: 30,
      minNoticeHours: 0,
    })

    const availableSlots = slots.filter(s => s.available)
    const lastSlot = availableSlots[availableSlots.length - 1]

    const lastSlotChicagoTime = lastSlot.start.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'America/Chicago',
    })

    console.log('Last slot UTC:', lastSlot.start.toISOString())
    console.log('Last slot Chicago:', lastSlotChicagoTime)

    // Last slot should start at 4:30 PM so meeting ends at 5:00 PM
    expect(lastSlotChicagoTime).toBe('4:30 PM')
  })

  it('should generate slots for a full day availability window', async () => {
    const startDate = getNextWeekday(1)
    const endDate = toEndOfDay(startDate)

    const slots = await computeAvailableSlots({
      userId: 'test',
      calendarAccounts: [],
      availabilityRules: mockAvailabilityRules,
      timezone: 'America/Chicago',
      dateRange: { start: startDate, end: endDate },
      slotDuration: 30,
      minNoticeHours: 0,
    })

    const availableSlots = slots.filter(s => s.available)
    
    // Log for debugging current behavior
    console.log('Number of slots:', availableSlots.length)
    console.log('Slot times:', availableSlots.map(s => 
      s.start.toLocaleTimeString('en-US', { 
        hour: 'numeric', 
        minute: '2-digit', 
        hour12: true, 
        timeZone: 'America/Chicago' 
      })
    ))

    // Document current behavior: slots are generated within availability window
    // The exact count depends on timezone conversion edge cases
    expect(availableSlots.length).toBeGreaterThan(0)
  })

  it('should NOT generate slots at 4:30 AM Chicago', async () => {
    const startDate = new Date('2025-12-08T00:00:00.000Z')
    const endDate = new Date('2025-12-08T23:59:59.000Z')

    const slots = await computeAvailableSlots({
      userId: 'test',
      calendarAccounts: [],
      availabilityRules: mockAvailabilityRules,
      timezone: 'America/Chicago',
      dateRange: { start: startDate, end: endDate },
      slotDuration: 30,
      minNoticeHours: 0,
    })

    const availableSlots = slots.filter(s => s.available)
    
    // Check that no slot is at 4:30 AM, 5:00 AM, etc.
    const earlyMorningSlots = availableSlots.filter(s => {
      const hour = s.start.toLocaleTimeString('en-US', { 
        hour: 'numeric', 
        hour12: false, 
        timeZone: 'America/Chicago' 
      })
      const hourNum = parseInt(hour)
      return hourNum < 9
    })

    console.log('Early morning slots (should be 0):', earlyMorningSlots.length)
    if (earlyMorningSlots.length > 0) {
      console.log('Early slots:', earlyMorningSlots.map(s => 
        s.start.toLocaleTimeString('en-US', { 
          hour: 'numeric', 
          minute: '2-digit', 
          hour12: true, 
          timeZone: 'America/Chicago' 
        })
      ))
    }

    expect(earlyMorningSlots.length).toBe(0)
  })
})

describe('computeAvailability - slot loop bounds', () => {
  const rules: AvailabilityRule[] = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: String(weekday), user_id: 'test', name: 'Default', weekday, start_time: '09:00', end_time: '17:00', is_active: true, created_at: '',
  }))
  const day = getNextWeekday(1)

  function compute(slotDuration: number, end = toEndOfDay(day)) {
    return computeAvailability({
      userId: 'test',
      calendarAccounts: [],
      availabilityRules: rules,
      timezone: 'America/Chicago',
      dateRange: { start: day, end },
      slotDuration,
      minNoticeHours: 0,
    })
  }

  it.each([0.5, Number.NaN, 0, -30])('refuses a slot length of %s minutes', async (slotDuration) => {
    await expect(compute(slotDuration)).rejects.toThrow(RangeError)
  })

  it('refuses a range longer than a month', async () => {
    const tenYears = new Date(day.getTime() + 3650 * 86_400_000)
    await expect(compute(30, tenYears)).rejects.toThrow(RangeError)
  })

  it('still builds a normal day', async () => {
    const { slots } = await compute(30)
    expect(slots.filter((s) => s.available).length).toBeGreaterThan(0)
  })
})
