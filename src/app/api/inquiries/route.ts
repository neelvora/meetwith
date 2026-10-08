import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { checkRateLimit, getClientId, RATE_LIMITS } from '@/lib/rateLimit'
import { validateInquiry } from '@/lib/inquiries/validateInquiry'
import {
  TURNSTILE_TOKEN_FIELD,
  turnstileRejection,
  verifyTurnstile,
} from '@/lib/turnstile'
import { deliverEmail, emailConfigured } from '@/lib/email/transport'
import { reportEmailResult } from '@/lib/email/send'
import { displayName, loadBusinessName, senderFor } from '@/lib/branding'
import {
  INQUIRY_ACKNOWLEDGEMENT_SUBJECT,
  inquiryAcknowledgementEmail,
  inquiryNotificationEmail,
  inquirySubject,
} from '@/lib/email/inquiry'
import { resolveBaseUrl } from '@/lib/baseUrl'
import { knownLinkCode } from '@/lib/links/known'

function tooMany(resetIn: number) {
  return NextResponse.json(
    { error: 'Too many requests. Please try again later.', retryAfter: resetIn },
    { status: 429, headers: { 'Retry-After': resetIn.toString() } }
  )
}

/**
 * A visitor asking to be contacted instead of booking a time. This stores an
 * inquiry, mails the owner and, when the visitor gave an email address,
 * mails them an acknowledgement. It never creates a booking, holds a time,
 * writes to a calendar or starts a payment.
 */
export async function POST(request: NextRequest) {
  try {
    const clientId = getClientId(request)

    const burst = checkRateLimit(`inquiry-burst:${clientId}`, RATE_LIMITS.inquiryBurst)
    if (!burst.success) return tooMany(burst.resetIn)

    const perMinute = checkRateLimit(`inquiry:${clientId}`, RATE_LIMITS.inquiry)
    if (!perMinute.success) return tooMany(perMinute.resetIn)

    const body = await request.json().catch(() => null)

    // Public endpoint: the visitor is never signed in
    const turnstile = await verifyTurnstile(body?.[TURNSTILE_TOKEN_FIELD], clientId)
    if (!turnstile.ok) {
      return turnstileRejection(turnstile, `inquiry from ${clientId}`)
    }

    const validation = validateInquiry(body)
    if (!validation.valid || !validation.data) {
      const first = validation.errors[0] || 'Please check your details'
      return NextResponse.json(
        { error: first.replace(/^\w+: /, ''), details: validation.errors },
        { status: 400 }
      )
    }

    if (!supabaseAdmin) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
    }

    const { username, eventTypeId, name, contactPreference, email, phone, message, intakeAnswers, linkCode } = validation.data

    const { data: host, error: hostError } = await supabaseAdmin
      .from('users')
      .select('id, email, name')
      .eq('username', username)
      .single()

    if (hostError || !host) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // A service id from someone else's page is dropped rather than refused
    let service: { id: string; name: string } | null = null
    if (eventTypeId) {
      const { data } = await supabaseAdmin
        .from('event_types')
        .select('id, name')
        .eq('id', eventTypeId)
        .eq('user_id', host.id)
        .maybeSingle()
      service = data
    }

    const storedLinkCode = await knownLinkCode(supabaseAdmin, host.id, linkCode)

    const { data: inquiry, error: insertError } = await supabaseAdmin
      .from('inquiries')
      .insert({
        user_id: host.id,
        event_type_id: service?.id ?? null,
        name,
        email: email ?? null,
        phone: phone ?? null,
        contact_preference: contactPreference,
        message: message ?? null,
        intake_answers: intakeAnswers ?? null,
        ...(storedLinkCode ? { link_code: storedLinkCode } : {}),
        status: 'new',
      })
      .select('id')
      .single()

    if (insertError || !inquiry) {
      console.error('Error creating inquiry:', insertError)
      return NextResponse.json(
        { error: 'We could not save your details. Please try again.' },
        { status: 500 }
      )
    }

    const businessName = await loadBusinessName(supabaseAdmin, host.id)

    // The inquiry is stored either way; a failed send is logged, not shown
    let sent = false
    if (emailConfigured() && host.email) {
      try {
        const { error: sendError } = await deliverEmail({
          from: senderFor(businessName),
          to: host.email,
          subject: inquirySubject(name),
          html: inquiryNotificationEmail({
            name,
            contactPreference,
            email,
            phone,
            serviceName: service?.name ?? null,
            message,
            intakeAnswers,
            dashboardUrl: `${resolveBaseUrl(request)}/dashboard/inquiries`,
          }),
        })
        if (sendError) console.error('Error sending inquiry email:', sendError)
        else sent = true
      } catch (error) {
        console.error('Error sending inquiry email:', error)
      }
    }
    reportEmailResult(`inquiry ${inquiry.id} notification`, { [host.email || 'host']: sent })

    // The visitor hears back by email whenever they gave an address
    if (emailConfigured() && email) {
      let acknowledged = false
      try {
        const { error: sendError } = await deliverEmail({
          from: senderFor(businessName),
          to: email,
          replyTo: host.email || undefined,
          subject: INQUIRY_ACKNOWLEDGEMENT_SUBJECT,
          html: inquiryAcknowledgementEmail({
            name,
            contactPreference,
            email,
            phone,
            serviceName: service?.name ?? null,
            intakeAnswers,
            businessName: displayName({ name: host.name, business_name: businessName }, username),
          }),
        })
        if (sendError) console.error('Error sending inquiry acknowledgement:', sendError)
        else acknowledged = true
      } catch (error) {
        console.error('Error sending inquiry acknowledgement:', error)
      }
      reportEmailResult(`inquiry ${inquiry.id} acknowledgement`, { [email]: acknowledged })
    }

    return NextResponse.json({ success: true, inquiryId: inquiry.id })
  } catch (error) {
    console.error('Error creating inquiry:', error)
    return NextResponse.json(
      { error: 'We could not save your details. Please try again.' },
      { status: 500 }
    )
  }
}
