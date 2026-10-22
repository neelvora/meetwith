import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'

const { db, redirect, notFound } = vi.hoisted(() => ({
  db: { current: null as unknown as import('./helpers/fakeSupabase').FakeSupabase },
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`)
  }),
  notFound: vi.fn(() => {
    throw new Error('NOT_FOUND')
  }),
}))

vi.mock('@/lib/supabase/server', () => ({
  get supabaseAdmin() {
    return db.current.asClient()
  },
}))
vi.mock('next/navigation', () => ({ redirect, notFound }))

import ServiceLinkPage from '@/app/[username]/[slug]/page'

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

function open(username: string, slug: string, search: Record<string, string | string[]> = {}) {
  return ServiceLinkPage({
    params: Promise.resolve({ username, slug }),
    searchParams: Promise.resolve(search),
  })
}

describe('per-service link', () => {
  beforeEach(() => {
    seed()
    redirect.mockClear()
    notFound.mockClear()
  })

  it('sends the visitor to that service on the booking page', async () => {
    await expect(open('svc-test', 'test-paid-service')).rejects.toThrow('REDIRECT /svc-test?service=test-paid-service')
  })

  it('keeps the ref so the visit is still counted for the link', async () => {
    await expect(open('svc-test', 'test-paid-service', { ref: 'abc123' })).rejects.toThrow(
      'REDIRECT /svc-test?service=test-paid-service&ref=abc123'
    )
  })

  it('shows the not found page for an unknown or inactive service', async () => {
    await expect(open('svc-test', 'nope')).rejects.toThrow('NOT_FOUND')
    await expect(open('svc-test', 'retired')).rejects.toThrow('NOT_FOUND')
    await expect(open('nobody', 'test-paid-service')).rejects.toThrow('NOT_FOUND')
    expect(redirect).not.toHaveBeenCalled()
  })
})
