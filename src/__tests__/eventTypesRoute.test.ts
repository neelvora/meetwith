import { describe, it, expect, vi, beforeEach } from 'vitest'

const inserted: Record<string, unknown>[] = []
const updated: Record<string, unknown>[] = []
const row = { id: 'evt-1', duration_minutes: 30 }

// A plain select is the ownership check on update (found) or the slug check
// on create (free); a select with neq is always the slug conflict check.
let plainSelectFinds = false

function createQuery() {
  let wrote = false
  let conflictCheck = false
  const query = {
    select: () => query,
    eq: () => query,
    neq() {
      conflictCheck = true
      return query
    },
    order: () => query,
    insert(values: Record<string, unknown>) {
      inserted.push(values)
      wrote = true
      return query
    },
    update(values: Record<string, unknown>) {
      updated.push(values)
      wrote = true
      return query
    },
    single() {
      if (conflictCheck) return Promise.resolve({ data: null, error: null })
      if (wrote || plainSelectFinds) return Promise.resolve({ data: row, error: null })
      return Promise.resolve({ data: null, error: null })
    },
  }
  return query
}

vi.mock('@/lib/supabase/server', () => ({
  supabaseAdmin: { from: () => createQuery() },
}))

vi.mock('@/lib/auth', () => ({ authOptions: {} }))

vi.mock('next-auth', () => ({
  getServerSession: vi.fn().mockResolvedValue({
    user: { id: 'user-1', email: 'host@example.com' },
  }),
}))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/event-types/route'
import { PUT } from '@/app/api/event-types/[id]/route'

function post(body: Record<string, unknown>) {
  return POST(
    new NextRequest('http://localhost/api/event-types', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    })
  )
}

function put(body: Record<string, unknown>) {
  return PUT(
    new NextRequest('http://localhost/api/event-types/evt-1', {
      method: 'PUT',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
    { params: Promise.resolve({ id: 'evt-1' }) }
  )
}

const base = { name: 'Site build', slug: 'site-build', duration: 30 }

describe('event type save with a price', () => {
  beforeEach(() => {
    inserted.length = 0
    updated.length = 0
    plainSelectFinds = false
  })

  it('stores a paid event type as integer cents', async () => {
    const res = await post({ ...base, is_paid: true, price: '1,250.50', deliverable: 'A site', delivery_time: '2 weeks' })

    expect(res.status).toBe(200)
    expect(inserted[0]).toMatchObject({
      is_paid: true,
      price_cents: 125050,
      monthly_fee_cents: null,
      currency: 'usd',
      deliverable: 'A site',
      delivery_time: '2 weeks',
    })
    expect(Number.isInteger(inserted[0].price_cents)).toBe(true)
  })

  it('rejects an invalid price on create and stores nothing', async () => {
    const res = await post({ ...base, is_paid: true, price: 'call me' })

    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/price/i)
    expect(inserted).toHaveLength(0)
  })

  it('rejects an invalid price on update and stores nothing', async () => {
    plainSelectFinds = true
    const res = await put({ ...base, is_paid: true, price: '' })

    expect(res.status).toBe(400)
    expect(updated).toHaveLength(0)
  })

  it('clears the money fields when a type is made free', async () => {
    plainSelectFinds = true
    const res = await put({ ...base, is_paid: false, price: '250' })

    expect(res.status).toBe(200)
    expect(updated[0]).toMatchObject({ is_paid: false, price_cents: null, monthly_fee_cents: null })
  })

  it('leaves the service fields alone when a save does not mention them', async () => {
    plainSelectFinds = true
    const res = await put({ name: 'Renamed' })

    expect(res.status).toBe(200)
    expect(updated[0]).not.toHaveProperty('is_paid')
    expect(updated[0]).not.toHaveProperty('price_cents')
  })
})
