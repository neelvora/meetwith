import { appendFileSync } from 'fs'
import { Resend } from 'resend'

export interface OutgoingEmail {
  from: string
  to: string
  subject: string
  html: string
  replyTo?: string
  /** content is base64 */
  attachments?: { filename: string; content: string }[]
}

export interface SendOutcome {
  error: { message: string } | null
}

/**
 * Every email leaves through here. With EMAIL_CAPTURE_PATH set, nothing is
 * delivered: each message is appended to that file as one JSON line so a
 * local run can be checked without a real inbox. Otherwise it goes to Resend,
 * whose result shape this mirrors.
 */
export function emailConfigured(): boolean {
  return Boolean(process.env.EMAIL_CAPTURE_PATH || process.env.RESEND_API_KEY)
}

export async function deliverEmail(message: OutgoingEmail): Promise<SendOutcome> {
  const capturePath = process.env.EMAIL_CAPTURE_PATH
  if (capturePath) {
    appendFileSync(
      capturePath,
      JSON.stringify({ capturedAt: new Date().toISOString(), ...message }) + '\n'
    )
    return { error: null }
  }

  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    return { error: { message: 'RESEND_API_KEY is not configured' } }
  }

  const { error } = await new Resend(apiKey).emails.send(message)
  return { error: error ? { message: error.message ?? String(error) } : null }
}
