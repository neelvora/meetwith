import { describe, it, expect } from 'vitest'
import { safeCallbackUrl } from '@/lib/callbackUrl'

describe('safeCallbackUrl', () => {
  it.each([
    '/dashboard/calendars',
    '/dashboard?tab=1#top',
    '/dashboard/bookings',
  ])('keeps the path %s', (path) => {
    expect(safeCallbackUrl(path)).toBe(path)
  })

  it.each([
    null,
    undefined,
    '',
    "javascript:fetch('/api/settings')",
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'https://evil.example',
    'https://www.meetwith.dev/dashboard',
    '//evil.example',
    '/\\evil.example',
    '\\\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    '/.//evil.example',
    '/x/..//evil.example',
    '/%2e//evil.example',
    'dashboard',
  ])('sends %j to /dashboard', (raw) => {
    expect(safeCallbackUrl(raw)).toBe('/dashboard')
  })

  describe('a full URL', () => {
    const SITE = 'https://www.meetwith.dev'

    it.each([
      ['https://www.meetwith.dev/dashboard/calendars', '/dashboard/calendars'],
      ['https://www.meetwith.dev/dashboard?tab=1#top', '/dashboard?tab=1#top'],
      ['HTTPS://WWW.MEETWITH.DEV/dashboard/bookings', '/dashboard/bookings'],
    ])('keeps %j on this site as %j', (raw, path) => {
      expect(safeCallbackUrl(raw, SITE)).toBe(path)
    })

    it.each([
      'https://evil.example/dashboard',
      'http://www.meetwith.dev/dashboard/calendars',
      'https://www.meetwith.dev.evil.example/dashboard/calendars',
      'https://www.meetwith.dev:8443/dashboard/calendars',
      'https://www.meetwith.dev@evil.example/dashboard/calendars',
      'https://www.meetwith.dev//evil.example',
      'https://www.meetwith.dev/\\evil.example',
      'https://www.meetwith.dev/\t/evil.example',
      'blob:https://www.meetwith.dev/0b1e5d3a',
      "javascript:fetch('/api/settings')",
    ])('sends %j to /dashboard', (raw) => {
      expect(safeCallbackUrl(raw, SITE)).toBe('/dashboard')
    })

    it('still checks a path the same way', () => {
      expect(safeCallbackUrl('/dashboard/calendars', SITE)).toBe('/dashboard/calendars')
      expect(safeCallbackUrl('//evil.example', SITE)).toBe('/dashboard')
    })

    it("uses the page's own origin in the browser", () => {
      expect(safeCallbackUrl(`${window.location.origin}/dashboard/calendars`)).toBe('/dashboard/calendars')
    })
  })
})
