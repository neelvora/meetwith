import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const sendEmail = vi.fn().mockResolvedValue({ error: null })

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendEmail }
  },
}))

import { deliverEmail, emailConfigured } from '@/lib/email/transport'

const message = {
  from: 'Test <test@example.com>',
  to: 'someone@example.com',
  subject: 'Hello',
  html: '<p>Hi</p>',
}

describe('email transport', () => {
  let dir: string
  const previousCapture = process.env.EMAIL_CAPTURE_PATH
  const previousKey = process.env.RESEND_API_KEY

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'meetwith-mail-'))
    sendEmail.mockClear()
    delete process.env.EMAIL_CAPTURE_PATH
    delete process.env.RESEND_API_KEY
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    if (previousCapture) process.env.EMAIL_CAPTURE_PATH = previousCapture
    else delete process.env.EMAIL_CAPTURE_PATH
    if (previousKey) process.env.RESEND_API_KEY = previousKey
    else delete process.env.RESEND_API_KEY
  })

  it('captures to a file instead of sending when a capture path is set', async () => {
    const capturePath = join(dir, 'emails.jsonl')
    process.env.EMAIL_CAPTURE_PATH = capturePath
    process.env.RESEND_API_KEY = 'would-send'

    const first = await deliverEmail(message)
    const second = await deliverEmail({ ...message, subject: 'Second' })

    expect(first.error).toBeNull()
    expect(second.error).toBeNull()
    expect(sendEmail).not.toHaveBeenCalled()

    const lines = readFileSync(capturePath, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject(message)
    expect(lines[1].subject).toBe('Second')
    expect(lines[0].capturedAt).toBeTruthy()
  })

  it('sends through Resend when only the API key is set', async () => {
    process.env.RESEND_API_KEY = 'test-key'

    const result = await deliverEmail(message)

    expect(result.error).toBeNull()
    expect(sendEmail).toHaveBeenCalledWith(message)
  })

  it('reports a missing configuration instead of throwing', async () => {
    expect(emailConfigured()).toBe(false)
    const result = await deliverEmail(message)
    expect(result.error?.message).toMatch(/RESEND_API_KEY/)
    expect(sendEmail).not.toHaveBeenCalled()
  })
})
