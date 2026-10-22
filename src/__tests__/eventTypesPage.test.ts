import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactElement } from 'react'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, redirect, notFound, getServerSession } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`)
  }),
  notFound: vi.fn(() => {
    throw new Error('NOT_FOUND')
  }),
  getServerSession: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('next/navigation', () => ({ redirect, notFound }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/app/dashboard/event-types/EventTypesClient', () => ({ default: () => null }))

import EventTypesPage from '@/app/dashboard/event-types/page'

function seed() {
  db.current = new FakeSupabase({
    users: [
      { id: 'host', username: 'svc-test', email: 'owner@example.com' },
      { id: 'plain', username: null, email: 'plain.person@example.com' },
    ],
    event_types: [
      { id: 'et-1', user_id: 'host', slug: 'test-paid-service', is_active: true },
      { id: 'et-2', user_id: 'host', slug: 'retired', is_active: false },
    ],
  })
}

describe('event types dashboard links', () => {
  beforeEach(() => seed())

  async function dashboardUsername() {
    const element = (await EventTypesPage()) as ReactElement<{ username: string }>
    return element.props.username
  }

  it('builds links from the owner username, not the email', async () => {
    getServerSession.mockResolvedValue({ user: { id: 'host', email: 'owner@example.com' } })
    expect(await dashboardUsername()).toBe('svc-test')
  })

  it('falls back to the email name when the owner has no username', async () => {
    getServerSession.mockResolvedValue({ user: { id: 'plain', email: 'plain.person@example.com' } })
    expect(await dashboardUsername()).toBe('plain.person')
  })
})
