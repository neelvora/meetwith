/**
 * Validation for an inquiry: a visitor asking to be contacted instead of
 * booking a time. Same shape as validateBookingRequest.
 */

import { readIntakeAnswers, readLinkCode, type IntakeAnswer } from '@/lib/booking/validateRequest'
import { checkName, isDisposableEmail, isValidEmail } from '@/lib/spamGuard'

export const CONTACT_PREFERENCES = ['email', 'text', 'phone'] as const
export type ContactPreference = (typeof CONTACT_PREFERENCES)[number]

const MAX_NAME_LENGTH = 200
const MAX_MESSAGE_LENGTH = 2000
const MAX_PHONE_LENGTH = 30
const MIN_PHONE_DIGITS = 7
const MAX_PHONE_DIGITS = 15

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface InquiryRequest {
  username: string
  eventTypeId?: string
  name: string
  contactPreference: ContactPreference
  email?: string
  phone?: string
  message?: string
  intakeAnswers?: IntakeAnswer[]
  linkCode?: string
}

export interface InquiryValidationResult {
  valid: boolean
  errors: string[]
  data?: InquiryRequest
}

/** The digits of a phone number once spaces, dashes, dots, parentheses and a leading plus are removed. */
export function phoneDigits(phone: string): string {
  return phone.trim().replace(/[\s\-.()]/g, '').replace(/^\+/, '')
}

function isContactPreference(value: unknown): value is ContactPreference {
  return typeof value === 'string' && (CONTACT_PREFERENCES as readonly string[]).includes(value)
}

function present(value: unknown): boolean {
  return value !== undefined && value !== null && !(typeof value === 'string' && value.trim() === '')
}

export function validateInquiry(body: unknown): InquiryValidationResult {
  if (!body || typeof body !== 'object') {
    return { valid: false, errors: ['Invalid request body'] }
  }

  const data = body as Record<string, unknown>
  const errors: string[] = []

  if (typeof data.username !== 'string' || data.username.trim() === '') {
    errors.push('username: Username is required')
  }

  const name = typeof data.name === 'string' ? data.name.trim() : ''
  if (!name) {
    errors.push('name: Your name is required')
  } else if (name.length > MAX_NAME_LENGTH) {
    errors.push('name: Name is too long')
  } else if (checkName(name).reason === 'name-content') {
    errors.push('name: Name cannot contain links or markup')
  }

  const contactPreference = data.contactPreference
  if (!isContactPreference(contactPreference)) {
    errors.push('contactPreference: Choose email, text or phone call')
  }

  let email: string | undefined
  if (present(data.email)) {
    if (typeof data.email !== 'string') {
      errors.push('email: Email address must be text')
    } else {
      email = data.email.trim().toLowerCase()
      if (!isValidEmail(email)) {
        errors.push('email: Enter a valid email address')
      } else if (isDisposableEmail(email)) {
        errors.push('email: Use an email address you check')
      }
    }
  } else if (contactPreference === 'email') {
    errors.push('email: Email address is required to be reached by email')
  }

  let phone: string | undefined
  if (present(data.phone)) {
    if (typeof data.phone !== 'string') {
      errors.push('phone: Phone number must be text')
    } else {
      phone = data.phone.trim()
      const digits = phoneDigits(phone)
      if (
        phone.length > MAX_PHONE_LENGTH ||
        !/^\d+$/.test(digits) ||
        digits.length < MIN_PHONE_DIGITS ||
        digits.length > MAX_PHONE_DIGITS
      ) {
        errors.push(`phone: Enter a phone number with ${MIN_PHONE_DIGITS} to ${MAX_PHONE_DIGITS} digits`)
      }
    }
  } else if (contactPreference === 'text' || contactPreference === 'phone') {
    errors.push('phone: Mobile number is required to be reached by text or phone call')
  }

  let message: string | undefined
  if (present(data.message)) {
    if (typeof data.message !== 'string') {
      errors.push('message: Message must be text')
    } else if (data.message.length > MAX_MESSAGE_LENGTH) {
      errors.push('message: Message is too long')
    } else if (/<script/i.test(data.message)) {
      errors.push('message: Invalid content in message')
    } else {
      message = data.message.trim()
    }
  }

  let intakeAnswers: IntakeAnswer[] | undefined
  if (data.intakeAnswers !== undefined && data.intakeAnswers !== null) {
    const read = readIntakeAnswers(data.intakeAnswers)
    if (read.error) errors.push(`intakeAnswers: ${read.error}`)
    else intakeAnswers = read.answers
  }

  if (data.eventTypeId !== undefined && data.eventTypeId !== null) {
    if (typeof data.eventTypeId !== 'string' || !UUID_REGEX.test(data.eventTypeId)) {
      errors.push('eventTypeId: Invalid UUID format')
    }
  }

  const link = readLinkCode(data.linkCode)
  if (link.error) errors.push(`linkCode: ${link.error}`)

  if (errors.length > 0) {
    return { valid: false, errors }
  }

  return {
    valid: true,
    errors: [],
    data: {
      username: (data.username as string).trim(),
      eventTypeId: (data.eventTypeId as string | null | undefined) || undefined,
      name,
      contactPreference: contactPreference as ContactPreference,
      email,
      phone,
      message,
      intakeAnswers,
      linkCode: link.code,
    },
  }
}
