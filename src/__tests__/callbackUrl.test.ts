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
})
