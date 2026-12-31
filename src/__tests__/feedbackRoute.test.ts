import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

vi.mock('next-auth', () => ({
  getServerSession: vi.fn().mockResolvedValue(null),
}))

vi.mock('@/lib/auth', () => ({
  authOptions: {},
}))

const sendEmail = vi.fn().mockResolvedValue({ error: null })

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendEmail }
  },
}))

vi.mock('@/lib/turnstile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/turnstile')>()),
  verifyTurnstile: vi.fn().mockResolvedValue({ ok: true, errorCodes: [] }),
}))

import { POST } from '@/app/api/feedback/route'
import { RATE_LIMITS } from '@/lib/rateLimit'
import { MAX_SCREENSHOT_BYTES } from '@/lib/feedbackScreenshot'
import { verifyTurnstile } from '@/lib/turnstile'

const mockVerifyTurnstile = vi.mocked(verifyTurnstile)

const previousResendKey = process.env.RESEND_API_KEY
const previousAppBaseUrl = process.env.APP_BASE_URL
const previousNextAuthUrl = process.env.NEXTAUTH_URL

process.env.RESEND_API_KEY = 'test-key'
delete process.env.APP_BASE_URL
delete process.env.NEXTAUTH_URL

afterAll(() => {
  if (previousResendKey) process.env.RESEND_API_KEY = previousResendKey
  else delete process.env.RESEND_API_KEY
  if (previousAppBaseUrl) process.env.APP_BASE_URL = previousAppBaseUrl
  if (previousNextAuthUrl) process.env.NEXTAUTH_URL = previousNextAuthUrl
})

/**
 * The rate limiter keys on client IP and its store is module-level, so every
 * test posts from an address of its own to stay out of the others' budgets.
 */
let ipCounter = 0
function nextIp(): string {
  ipCounter++
  return `203.0.113.${ipCounter}`
}

function post(
  ip: string,
  {
    origin = 'https://meetwith.dev',
    screenshot,
  }: { origin?: string | null; screenshot?: { type: string; data: string } } = {}
) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    host: 'meetwith.dev',
    'x-forwarded-for': ip,
  }
  if (origin) headers.origin = origin

  return POST(
    new Request('https://meetwith.dev/api/feedback', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        feedback: 'The booking page loads slowly on mobile.',
        screenshot,
        'cf-turnstile-response': 'token',
      }),
    })
  )
}

beforeEach(() => {
  sendEmail.mockClear()
  mockVerifyTurnstile.mockClear()
})

describe('feedback route origin check', () => {
  it('sends the email for a post from the site', async () => {
    const response = await post(nextIp())

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true })
    expect(sendEmail).toHaveBeenCalledTimes(1)
  })

  it('accepts a post identified by Referer alone', async () => {
    const ip = nextIp()
    const response = await POST(
      new Request('https://meetwith.dev/api/feedback', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: 'meetwith.dev',
          'x-forwarded-for': ip,
          referer: 'https://meetwith.dev/dashboard',
        },
        body: JSON.stringify({
          feedback: 'Referer only',
          'cf-turnstile-response': 'token',
        }),
      })
    )

    expect(response.status).toBe(200)
    expect(sendEmail).toHaveBeenCalledTimes(1)
  })

  it('drops a cross-origin post without sending mail', async () => {
    const response = await post(nextIp(), { origin: 'https://evil.example' })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true })
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('drops a post with no Origin or Referer at all', async () => {
    const response = await post(nextIp(), { origin: null })

    expect(response.status).toBe(200)
    expect(sendEmail).not.toHaveBeenCalled()
  })
})

describe('feedback route rate limit', () => {
  it('stops sending once the mail budget is spent', async () => {
    const ip = nextIp()

    for (let i = 0; i < RATE_LIMITS.feedback.limit; i++) {
      const allowed = await post(ip)
      expect(allowed.status).toBe(200)
    }
    expect(sendEmail).toHaveBeenCalledTimes(RATE_LIMITS.feedback.limit)

    const blocked = await post(ip)
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBeTruthy()
    expect(sendEmail).toHaveBeenCalledTimes(RATE_LIMITS.feedback.limit)
  })

  it('refuses a burst before it costs a Turnstile call', async () => {
    const ip = nextIp()

    for (let i = 0; i < RATE_LIMITS.feedbackBurst.limit; i++) {
      await post(ip)
    }
    mockVerifyTurnstile.mockClear()

    const blocked = await post(ip)
    expect(blocked.status).toBe(429)
    expect(mockVerifyTurnstile).not.toHaveBeenCalled()
  })

  it('does not spend the burst ceiling on cross-origin drops', async () => {
    const ip = nextIp()

    for (let i = 0; i < RATE_LIMITS.feedbackBurst.limit + 1; i++) {
      await post(ip, { origin: 'https://evil.example' })
    }

    // The origin check runs first, so the burst counter never saw those, and a
    // real submission from the same address still gets through.
    const response = await post(ip)
    expect(response.status).toBe(200)
    expect(sendEmail).toHaveBeenCalledTimes(1)
  })

  it('keeps one address budget separate from another', async () => {
    const busy = nextIp()
    for (let i = 0; i < RATE_LIMITS.feedback.limit + 1; i++) {
      await post(busy)
    }

    sendEmail.mockClear()
    const response = await post(nextIp())

    expect(response.status).toBe(200)
    expect(sendEmail).toHaveBeenCalledTimes(1)
  })
})

describe('feedback route screenshot', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  function pngOfSize(size: number): string {
    return Buffer.concat([png, Buffer.alloc(size - png.length)]).toString('base64')
  }

  it('attaches a valid image to the email', async () => {
    const data = png.toString('base64')
    const response = await post(nextIp(), { screenshot: { type: 'image/png', data } })

    expect(response.status).toBe(200)
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [{ filename: 'screenshot.png', content: data }],
      })
    )
  })

  it('accepts an image of exactly 3 MB', async () => {
    const data = pngOfSize(MAX_SCREENSHOT_BYTES)
    const response = await post(nextIp(), { screenshot: { type: 'image/png', data } })

    expect(response.status).toBe(200)
    expect(sendEmail).toHaveBeenCalledTimes(1)
  })

  it('sends no attachment when there is no image', async () => {
    const response = await post(nextIp())

    expect(response.status).toBe(200)
    expect(sendEmail.mock.calls[0][0]).not.toHaveProperty('attachments')
  })

  it.each([
    ['a type that is not allowed', 'image/svg+xml', Buffer.from('<svg/>').toString('base64')],
    ['bytes that are not the declared type', 'image/png', Buffer.from('<html>').toString('base64')],
    ['data that is not base64', 'image/png', 'not base64!'],
    ['an image one byte over 3 MB', 'image/png', pngOfSize(MAX_SCREENSHOT_BYTES + 1)],
    ['an image far over 3 MB', 'image/png', pngOfSize(MAX_SCREENSHOT_BYTES + 1024)],
  ])('rejects %s with a 400', async (_label, type, data) => {
    const response = await post(nextIp(), { screenshot: { type, data } })

    expect(response.status).toBe(400)
    expect((await response.json()).error).toBeTruthy()
    expect(sendEmail).not.toHaveBeenCalled()
  })
})
