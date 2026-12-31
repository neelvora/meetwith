// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const MEET_URL = 'https://meet.google.com/abc-defg-hij'

const { selected, sendReminderEmail } = vi.hoisted(() => ({
  selected: { columns: '' },
  sendReminderEmail: vi.fn(),
}))

const booking = {
  id: 'bk-1',
  start_time: '2030-03-04T16:00:00.000Z',
  attendee_name: 'Pat Visitor',
  attendee_email: 'pat@example.com',
  location: 'https://meet.google.com/abc-defg-hij',
  event_types: {
    name: 'Intro call',
    duration_minutes: 30,
    users: { id: null, name: 'Host', timezone: 'America/Chicago', notification_preferences: null },
  },
}

vi.mock('@/lib/supabase/server', () => {
  const query = {
    select(columns: string) {
      selected.columns = columns
      return query
    },
    update: () => query,
    eq: () => query,
    gte: () => query,
    lte: () => query,
    then: (resolve: (result: unknown) => unknown) => resolve({ data: [booking], error: null }),
  }
  return { supabaseAdmin: { from: () => query } }
})
vi.mock('@/lib/email', () => ({ sendReminderEmail }))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/cron/reminders/route'

function bookingColumns(): string[] {
  const schema = readFileSync(path.resolve(__dirname, '../../db/schema.sql'), 'utf8')
  const table = schema.match(/CREATE TABLE IF NOT EXISTS bookings \(\n([\s\S]*?)\n\);/)![1]
  return table.split('\n').map((line) => line.trim().split(/\s+/)[0])
}

function runCron() {
  return GET(
    new NextRequest('http://localhost:3000/api/cron/reminders', {
      headers: { authorization: 'Bearer test-cron-secret' },
    })
  )
}

describe('the reminder cron', () => {
  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', 'test-cron-secret')
    sendReminderEmail.mockReset().mockResolvedValue(true)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('only asks for columns the bookings table has', async () => {
    await runCron()

    // Drop the joined tables, leaving the booking's own columns
    const own = selected.columns
      .slice(0, selected.columns.indexOf('event_types'))
      .split(',')
      .map((column) => column.trim())
      .filter(Boolean)

    expect(own).toContain('start_time')
    expect(own.filter((column) => !bookingColumns().includes(column))).toEqual([])
  })

  it('puts the Meet link saved on the booking into the reminder', async () => {
    const res = await runCron()

    expect(res.status).toBe(200)
    expect(sendReminderEmail).toHaveBeenCalledWith(expect.objectContaining({ meetLink: MEET_URL }))
  })
})
