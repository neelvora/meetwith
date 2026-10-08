/**
 * How an inquiry asked to be reached, shared by the visitor's confirmation,
 * the owner's email and the dashboard so all three say the same thing.
 */

import type { ContactPreference } from './validateInquiry'

export type { ContactPreference }

export interface ContactDetails {
  contactPreference: ContactPreference
  email?: string | null
  phone?: string | null
}

const CHANNEL_LABELS: Record<ContactPreference, string> = {
  email: 'Email',
  text: 'Text message',
  phone: 'Phone call',
}

const CHANNEL_PHRASES: Record<ContactPreference, string> = {
  email: 'by email',
  text: 'by text',
  phone: 'by phone',
}

export function channelLabel(preference: ContactPreference): string {
  return CHANNEL_LABELS[preference]
}

/** The address or number for the channel they chose. */
export function contactDetail(details: ContactDetails): string {
  return (details.contactPreference === 'email' ? details.email : details.phone) || ''
}

/** "by text at 555 123 4567" */
export function reachPhrase(details: ContactDetails): string {
  return `${CHANNEL_PHRASES[details.contactPreference]} at ${contactDetail(details)}`
}

export function telHref(phone: string): string {
  const trimmed = phone.trim()
  const digits = trimmed.replace(/\D/g, '')
  return `tel:${trimmed.startsWith('+') ? '+' : ''}${digits}`
}

export function contactHref(details: ContactDetails): string {
  const detail = contactDetail(details)
  return details.contactPreference === 'email' ? `mailto:${detail}` : telHref(detail)
}
