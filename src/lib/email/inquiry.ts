import { escapeHtml } from '@/lib/spamGuard'
import { channelLabel, contactDetail, contactHref, reachPhrase, type ContactPreference } from '@/lib/inquiries/contact'

export interface InquiryEmailDetails {
  name: string
  contactPreference: ContactPreference
  email?: string | null
  phone?: string | null
  serviceName?: string | null
  message?: string | null
  intakeAnswers?: Array<{ question: string; answer: string }> | null
  dashboardUrl: string
}

export function inquirySubject(name: string): string {
  return `New inquiry from ${name}`
}

function row(label: string, value: string): string {
  return `
    <tr>
      <td style="padding: 8px 0; vertical-align: top;">
        <span style="color: #9ca3af; font-size: 14px;">${label}</span>
      </td>
      <td style="padding: 8px 0; text-align: right;">
        <span style="color: #ffffff; font-size: 14px;">${value}</span>
      </td>
    </tr>`
}

/**
 * Sent to the owner when a visitor asks to be contacted instead of booking a
 * time. Every visitor value is escaped: the form is public.
 */
export function inquiryNotificationEmail(details: InquiryEmailDetails): string {
  const safeName = escapeHtml(details.name)
  const detail = contactDetail(details)
  const safeDetail = escapeHtml(detail)
  const safeHref = escapeHtml(contactHref(details))
  const otherEmail = details.contactPreference !== 'email' && details.email ? escapeHtml(details.email) : ''
  const answers = (details.intakeAnswers || []).filter(a => a.question && a.answer)

  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>New inquiry</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #0f0f0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
          <tr>
            <td>
              <div style="text-align: center; margin-bottom: 32px;">
                <h1 style="margin: 0; font-size: 24px; font-weight: 700; color: #ffffff;">
                  <span style="color: #8b5cf6;">Meet</span>With
                </h1>
              </div>

              <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.02)); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; padding: 32px;">
                <h2 style="margin: 0 0 8px 0; font-size: 20px; color: #ffffff; text-align: center;">
                  ${safeName}
                </h2>
                <p style="margin: 0 0 24px 0; color: #9ca3af; font-size: 14px; text-align: center;">
                  asked to be contacted instead of booking a time
                </p>

                <div style="background: rgba(255, 255, 255, 0.05); border-radius: 12px; padding: 20px; margin-bottom: 24px;">
                  <table width="100%" cellpadding="0" cellspacing="0">
                    ${row('Reach them by', escapeHtml(channelLabel(details.contactPreference)))}
                    ${row(details.contactPreference === 'email' ? 'Email' : 'Number', `<a href="${safeHref}" style="color: #8b5cf6; text-decoration: none;">${safeDetail}</a>`)}
                    ${otherEmail ? row('Email', `<a href="mailto:${otherEmail}" style="color: #8b5cf6; text-decoration: none;">${otherEmail}</a>`) : ''}
                    ${details.serviceName ? row('Service', escapeHtml(details.serviceName)) : ''}
                  </table>
                </div>

                ${details.message ? `
                <div style="background: rgba(139, 92, 246, 0.1); border: 1px solid rgba(139, 92, 246, 0.2); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
                  <p style="margin: 0 0 4px 0; color: #a78bfa; font-size: 12px; font-weight: 600; text-transform: uppercase;">Message from ${safeName}</p>
                  <p style="margin: 0; color: #d1d5db; font-size: 14px; white-space: pre-wrap;">${escapeHtml(details.message)}</p>
                </div>
                ` : ''}

                ${answers.length > 0 ? `
                <div style="background: rgba(255, 255, 255, 0.05); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
                  <p style="margin: 0 0 8px 0; color: #a78bfa; font-size: 12px; font-weight: 600; text-transform: uppercase;">What they told us</p>
                  ${answers.map(a => `
                  <p style="margin: 0 0 6px 0; font-size: 14px;">
                    <span style="color: #9ca3af;">${escapeHtml(a.question)}</span><br />
                    <span style="color: #ffffff;">${escapeHtml(a.answer)}</span>
                  </p>`).join('')}
                </div>
                ` : ''}

                <p style="margin: 0 0 24px 0; color: #d1d5db; font-size: 14px; text-align: center;">
                  Reply to them directly ${escapeHtml(reachPhrase(details))}.
                </p>

                <div style="text-align: center;">
                  <a href="${escapeHtml(details.dashboardUrl)}" style="color: #8b5cf6; font-size: 14px; text-decoration: none;">
                    See all inquiries in your dashboard
                  </a>
                </div>
              </div>

              <div style="text-align: center; margin-top: 32px;">
                <p style="color: #4b5563; font-size: 11px; margin: 0;">
                  Powered by <a href="https://meetwith.dev" style="color: #8b5cf6; text-decoration: none;">MeetWith</a>
                </p>
              </div>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `
}

export interface InquiryAcknowledgementDetails {
  name: string
  contactPreference: ContactPreference
  email?: string | null
  phone?: string | null
  serviceName?: string | null
  intakeAnswers?: Array<{ question: string; answer: string }> | null
  /** The business name when set, else the owner's name */
  businessName: string
}

export const INQUIRY_ACKNOWLEDGEMENT_SUBJECT = 'We got your message'

/**
 * Sent to the visitor right after they ask to be contacted, from the
 * business, so they know it arrived and when to expect a reply.
 */
export function inquiryAcknowledgementEmail(details: InquiryAcknowledgementDetails): string {
  const safeBusiness = escapeHtml(details.businessName)
  const answers = (details.intakeAnswers || []).filter(a => a.question && a.answer)
  const paragraph = 'margin: 0 0 16px 0; color: #d1d5db; font-size: 15px; line-height: 1.6;'

  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>We got your message</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #0f0f0f; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
        <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; padding: 40px 20px;">
          <tr>
            <td>
              <div style="text-align: center; margin-bottom: 32px;">
                <h1 style="margin: 0; font-size: 24px; font-weight: 700; color: #ffffff;">${safeBusiness}</h1>
              </div>

              <div style="background: linear-gradient(135deg, rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.02)); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; padding: 32px;">
                <p style="${paragraph}">Hi ${escapeHtml(details.name)},</p>
                <p style="${paragraph}">We got your message. We will reach out ${escapeHtml(reachPhrase(details))} within one business day.</p>
                ${details.serviceName ? `<p style="${paragraph}">You asked about: ${escapeHtml(details.serviceName)}.</p>` : ''}

                ${answers.length > 0 ? `
                <div style="background: rgba(255, 255, 255, 0.05); border-radius: 8px; padding: 16px; margin-bottom: 16px;">
                  <p style="margin: 0 0 8px 0; color: #a78bfa; font-size: 12px; font-weight: 600; text-transform: uppercase;">What you told us</p>
                  ${answers.map(a => `
                  <p style="margin: 0 0 6px 0; font-size: 14px;">
                    <span style="color: #9ca3af;">${escapeHtml(a.question)}</span><br />
                    <span style="color: #ffffff;">${escapeHtml(a.answer)}</span>
                  </p>`).join('')}
                </div>
                ` : ''}

                <p style="${paragraph}">If anything changes before then, reply to this email.</p>
                <p style="margin: 0; color: #ffffff; font-size: 15px;">${safeBusiness}</p>
              </div>

              <div style="text-align: center; margin-top: 32px;">
                <p style="color: #4b5563; font-size: 11px; margin: 0;">
                  Powered by <a href="https://meetwith.dev" style="color: #8b5cf6; text-decoration: none;">MeetWith</a>
                </p>
              </div>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `
}
