import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { FakeSupabase } from './helpers/fakeSupabase'
import { DEFAULT_FROM, displayName, loadBusinessName, senderFor } from '@/lib/branding'

describe('displayName', () => {
  it('prefers the business name, then the name, then the fallback', () => {
    expect(displayName({ name: 'Test Owner', business_name: 'Example Studio' }, 'svc')).toBe('Example Studio')
    expect(displayName({ name: 'Test Owner', business_name: null }, 'svc')).toBe('Test Owner')
    expect(displayName({ name: 'Test Owner', business_name: '   ' }, 'svc')).toBe('Test Owner')
    expect(displayName({ name: null }, 'svc')).toBe('svc')
    expect(displayName({}, 'Host')).toBe('Host')
  })
})

describe('senderFor', () => {
  const previous = process.env.EMAIL_FROM

  beforeEach(() => {
    delete process.env.EMAIL_FROM
  })

  afterEach(() => {
    if (previous === undefined) delete process.env.EMAIL_FROM
    else process.env.EMAIL_FROM = previous
  })

  it('falls back to the MeetWith sender when EMAIL_FROM is not set', () => {
    expect(DEFAULT_FROM).toBe('MeetWith <bookings@meetwith.dev>')
    expect(senderFor()).toBe(DEFAULT_FROM)
    expect(senderFor(null)).toBe(DEFAULT_FROM)
    expect(senderFor('Example Studio')).toBe('Example Studio <bookings@meetwith.dev>')
  })

  it('uses EMAIL_FROM as is without a business name', () => {
    process.env.EMAIL_FROM = 'Bookings <mail@example.com>'
    expect(senderFor()).toBe('Bookings <mail@example.com>')
  })

  it('keeps the EMAIL_FROM address and swaps in the business name', () => {
    process.env.EMAIL_FROM = 'Bookings <mail@example.com>'
    expect(senderFor('Example Studio')).toBe('Example Studio <mail@example.com>')
  })

  it('accepts a bare address in EMAIL_FROM', () => {
    process.env.EMAIL_FROM = 'mail@example.com'
    expect(senderFor()).toBe('mail@example.com')
    expect(senderFor('Example Studio')).toBe('Example Studio <mail@example.com>')
  })

  it('keeps a business name from breaking the header', () => {
    process.env.EMAIL_FROM = 'mail@example.com'
    expect(senderFor('Example, Studio')).toBe('"Example, Studio" <mail@example.com>')
    expect(senderFor('Evil <x@y.z>\r\nBcc: a@b.c')).not.toMatch(/[\r\n]/)
  })

  it('falls back to the MeetWith sender when no address can be read from EMAIL_FROM', () => {
    process.env.EMAIL_FROM = 'not an address'
    expect(senderFor()).toBe(DEFAULT_FROM)
    expect(senderFor('Example Studio')).toBe('Example Studio <bookings@meetwith.dev>')
    process.env.EMAIL_FROM = 'Bookings <not an address>'
    expect(senderFor()).toBe(DEFAULT_FROM)
    process.env.EMAIL_FROM = '   '
    expect(senderFor()).toBe(DEFAULT_FROM)
  })
})

describe('loadBusinessName', () => {
  it('returns the trimmed business name, or null when unset', async () => {
    const db = new FakeSupabase({
      users: [
        { id: 'a', business_name: ' Example Studio ' },
        { id: 'b', business_name: null },
      ],
    })
    expect(await loadBusinessName(db.asClient(), 'a')).toBe('Example Studio')
    expect(await loadBusinessName(db.asClient(), 'b')).toBeNull()
    expect(await loadBusinessName(db.asClient(), 'missing')).toBeNull()
  })

  it('returns null when the read fails, such as before the column exists', async () => {
    const failing = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: { code: '42703', message: 'column users.business_name does not exist' } }),
          }),
        }),
      }),
    }
    expect(await loadBusinessName(failing as never, 'a')).toBeNull()
  })
})
