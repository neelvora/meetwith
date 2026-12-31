import { describe, it, expect, vi, beforeEach } from 'vitest'

const { computeAvailability } = vi.hoisted(() => ({ computeAvailability: vi.fn() }))

vi.mock('@/lib/supabase/server', () => ({ supabaseAdmin: null }))
vi.mock('@/lib/availability/computeSlots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/availability/computeSlots')>()),
  computeAvailability,
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/availability/slots/route'

let ipCounter = 0
function get(query: string) {
  ipCounter++
  return GET(
    new NextRequest(`http://localhost:3000/api/availability/slots?${query}`, {
      headers: { 'x-forwarded-for': `198.51.100.${ipCounter}` },
    })
  )
}

const weekStart = new Date(Date.now() + 86_400_000)
const weekEnd = new Date(weekStart.getTime() + 7 * 86_400_000)
const week = `start=${weekStart.toISOString()}&end=${weekEnd.toISOString()}`

describe('slot lookup bounds', () => {
  beforeEach(() => {
    computeAvailability.mockReset()
    computeAvailability.mockResolvedValue({ slots: [], paused: false })
  })

  it.each(['0', '-30', 'abc', '0.5', '4', '1441'])(
    'refuses duration=%s with 400 and computes nothing',
    async (duration) => {
      const res = await get(`${week}&duration=${duration}`)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Invalid duration')
      expect(computeAvailability).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['a range of ten years', weekStart, new Date(weekStart.getTime() + 3650 * 86_400_000)],
    ['an end before the start', weekEnd, weekStart],
    ['a start that is not a date', new Date('nonsense'), weekEnd],
  ])('refuses %s with 400 and computes nothing', async (_label, start, end) => {
    const startParam = Number.isNaN(start.getTime()) ? 'nonsense' : start.toISOString()
    const res = await get(`start=${startParam}&end=${end.toISOString()}&duration=30`)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Invalid date range')
    expect(computeAvailability).not.toHaveBeenCalled()
  })

  it('answers the booking page request for one week', async () => {
    const res = await get(`${week}&duration=30`)
    expect(res.status).toBe(200)
    expect(computeAvailability).toHaveBeenCalledTimes(1)
    expect(computeAvailability.mock.calls[0][0].slotDuration).toBe(30)
  })
})
