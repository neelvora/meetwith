import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { checkRateLimit, getClientId, RATE_LIMITS } from '@/lib/rateLimit'
import { escapeHtml, isSameOrigin } from '@/lib/spamGuard'
import {
  TURNSTILE_TOKEN_FIELD,
  turnstileRejection,
  verifyTurnstile,
} from '@/lib/turnstile'
import { deliverEmail, emailConfigured } from '@/lib/email/transport'
import {
  MAX_SCREENSHOT_BYTES,
  SCREENSHOT_SIZE_ERROR,
  SCREENSHOT_TYPE_ERROR,
  SCREENSHOT_TYPES,
} from '@/lib/feedbackScreenshot'

// The declared type comes from the client, so the file's first bytes must agree
function matchesType(bytes: Buffer, type: string): boolean {
  const head = bytes.subarray(0, 12).toString('latin1')
  if (type === 'image/png') return head.startsWith('\x89PNG\r\n\x1a\n')
  if (type === 'image/jpeg') return head.startsWith('\xff\xd8\xff')
  if (type === 'image/gif') return head.startsWith('GIF87a') || head.startsWith('GIF89a')
  return head.startsWith('RIFF') && head.slice(8) === 'WEBP'
}

function readScreenshot(
  input: unknown
): { error: string } | { filename: string; content: string } {
  const { type, data } = (input ?? {}) as { type?: unknown; data?: unknown }
  if (typeof type !== 'string' || !SCREENSHOT_TYPES.includes(type) || typeof data !== 'string') {
    return { error: SCREENSHOT_TYPE_ERROR }
  }
  if (data.length > Math.ceil(MAX_SCREENSHOT_BYTES / 3) * 4) {
    return { error: SCREENSHOT_SIZE_ERROR }
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    return { error: SCREENSHOT_TYPE_ERROR }
  }

  const bytes = Buffer.from(data, 'base64')
  if (bytes.length > MAX_SCREENSHOT_BYTES) return { error: SCREENSHOT_SIZE_ERROR }
  if (!matchesType(bytes, type)) return { error: SCREENSHOT_TYPE_ERROR }

  return { filename: `screenshot.${type.split('/')[1]}`, content: data }
}

export async function POST(request: Request) {
  // This route reads a session but does not require one, so it is postable
  // anonymously and mails out on every call.
  const clientId = getClientId(request)

  try {
    // The form only ever posts from a page on this site, so a request with no
    // matching Origin did not come from it. Answered with the same 200 a real
    // submission gets, because an error is what tells a bot to retry.
    if (!isSameOrigin(request)) {
      console.warn(`[feedback] dropped (bad-origin) from ${clientId}`)
      return NextResponse.json({ success: true })
    }

    // Abuse ceiling, checked before the Turnstile call so hammering the route
    // is refused without spending an outbound request on it.
    const burst = checkRateLimit(`feedback-burst:${clientId}`, RATE_LIMITS.feedbackBurst)
    if (!burst.success) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': burst.resetIn.toString() } }
      )
    }

    const session = await getServerSession(authOptions)
    const body = await request.json()
    const { feedback, email, screenshot } = body

    const turnstile = await verifyTurnstile(body?.[TURNSTILE_TOKEN_FIELD], clientId)
    if (!turnstile.ok) {
      return turnstileRejection(turnstile, `feedback from ${clientId}`)
    }

    if (!feedback?.trim()) {
      return NextResponse.json({ error: 'Feedback is required' }, { status: 400 })
    }

    const attachment = screenshot ? readScreenshot(screenshot) : null
    if (attachment && 'error' in attachment) {
      return NextResponse.json({ error: attachment.error }, { status: 400 })
    }

    // Mail budget. Runs after every gate that could still reject, so a rejected
    // request does not spend the sender's allowance for real feedback.
    const perIp = checkRateLimit(`feedback:${clientId}`, RATE_LIMITS.feedback)
    if (!perIp.success) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': perIp.resetIn.toString() } }
      )
    }

    if (!emailConfigured()) {
      throw new Error('RESEND_API_KEY is not configured')
    }
    const userEmail = email || session?.user?.email || 'Anonymous'
    const userName = session?.user?.name || 'Unknown User'

    // This endpoint is postable anonymously, so treat every field as hostile
    // before it goes into an HTML email body.
    const safeFeedback = escapeHtml(String(feedback))
    const safeUserName = escapeHtml(String(userName))
    const safeUserEmail = escapeHtml(String(userEmail))
    const safeReplyTo = email ? escapeHtml(String(email)) : ''

    // Send feedback email to you
    const { error: sendError } = await deliverEmail({
      from: 'MeetWith Feedback <notifications@meetwith.dev>',
      to: 'neelbvora@gmail.com',
      subject: `📝 New Feedback from ${safeUserName}`,
      ...(attachment && { attachments: [attachment] }),
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <h2 style="color: #7c3aed; margin-bottom: 20px;">New Feedback Received</h2>
          
          <div style="background: #f3f4f6; padding: 16px; border-radius: 8px; margin-bottom: 20px;">
            <p style="margin: 0 0 8px 0;"><strong>From:</strong> ${safeUserName}</p>
            <p style="margin: 0 0 8px 0;"><strong>Email:</strong> ${safeUserEmail}</p>
            <p style="margin: 0;"><strong>Logged in:</strong> ${session ? 'Yes' : 'No'}</p>
          </div>
          
          <div style="background: #faf5ff; border-left: 4px solid #7c3aed; padding: 16px; border-radius: 0 8px 8px 0;">
            <p style="margin: 0; white-space: pre-wrap; color: #1f2937;">${safeFeedback}</p>
          </div>
          
          ${email ? `
          <div style="margin-top: 20px;">
            <a href="mailto:${safeReplyTo}" style="display: inline-block; background: #7c3aed; color: white; padding: 10px 20px; border-radius: 8px; text-decoration: none;">
              Reply to ${safeReplyTo}
            </a>
          </div>
          ` : ''}
          
          <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;" />
          <p style="color: #9ca3af; font-size: 12px;">
            Sent from MeetWith feedback form • ${new Date().toLocaleString()}
          </p>
        </div>
      `,
    })

    // Resend reports failures in the result rather than by throwing, so an
    // unchecked call reports success for mail that was never delivered.
    if (sendError) {
      console.error('Feedback email failed to send:', sendError)
      return NextResponse.json(
        { error: 'Failed to send feedback' },
        { status: 500 }
      )
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Feedback error:', error)
    return NextResponse.json(
      { error: 'Failed to send feedback' },
      { status: 500 }
    )
  }
}
