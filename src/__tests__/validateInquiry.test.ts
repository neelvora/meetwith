import { describe, it, expect } from 'vitest'
import { validateInquiry, phoneDigits } from '@/lib/inquiries/validateInquiry'

const base = { username: 'host', name: '  Pat Visitor  ' }

function errorsFor(body: Record<string, unknown>) {
  const result = validateInquiry(body)
  expect(result.valid).toBe(false)
  expect(result.data).toBeUndefined()
  return result.errors
}

describe('validateInquiry', () => {
  it('accepts the email channel with an email address', () => {
    const result = validateInquiry({ ...base, contactPreference: 'email', email: ' Pat@Example.com ' })
    expect(result.valid).toBe(true)
    expect(result.data).toMatchObject({
      username: 'host',
      name: 'Pat Visitor',
      contactPreference: 'email',
      email: 'pat@example.com',
    })
    expect(result.data?.phone).toBeUndefined()
  })

  it('accepts the text channel with a mobile number', () => {
    const result = validateInquiry({ ...base, contactPreference: 'text', phone: '+1 (555) 123-4567' })
    expect(result.valid).toBe(true)
    expect(result.data).toMatchObject({ contactPreference: 'text', phone: '+1 (555) 123-4567' })
    expect(result.data?.email).toBeUndefined()
  })

  it('accepts the phone channel with a number written with dots', () => {
    const result = validateInquiry({ ...base, contactPreference: 'phone', phone: '555.123.4567' })
    expect(result.valid).toBe(true)
    expect(result.data).toMatchObject({ contactPreference: 'phone', phone: '555.123.4567' })
  })

  it('keeps an optional email on the text channel and still checks it', () => {
    const ok = validateInquiry({ ...base, contactPreference: 'text', phone: '5551234567', email: 'pat@example.com' })
    expect(ok.data?.email).toBe('pat@example.com')

    expect(errorsFor({ ...base, contactPreference: 'text', phone: '5551234567', email: 'not-an-email' }))
      .toEqual([expect.stringMatching(/^email:/)])
  })

  it('rejects the email channel without an email address', () => {
    expect(errorsFor({ ...base, contactPreference: 'email' })).toEqual([expect.stringMatching(/^email: Email address is required/)])
  })

  it('rejects the text channel without a mobile number', () => {
    expect(errorsFor({ ...base, contactPreference: 'text', email: 'pat@example.com' }))
      .toEqual([expect.stringMatching(/^phone: Mobile number is required/)])
  })

  it('rejects the phone channel without a number', () => {
    expect(errorsFor({ ...base, contactPreference: 'phone', phone: '   ' }))
      .toEqual([expect.stringMatching(/^phone: Mobile number is required/)])
  })

  it('rejects a malformed email address', () => {
    expect(errorsFor({ ...base, contactPreference: 'email', email: 'pat@@example' })).toEqual(['email: Enter a valid email address'])
  })

  it('rejects a throwaway inbox', () => {
    expect(errorsFor({ ...base, contactPreference: 'email', email: 'pat@mailinator.com' })).toEqual(['email: Use an email address you check'])
  })

  it('rejects a phone number with too few digits', () => {
    expect(errorsFor({ ...base, contactPreference: 'text', phone: '555-12' })).toEqual([expect.stringMatching(/^phone: Enter a phone number/)])
  })

  it('rejects a phone number with letters or too many digits', () => {
    expect(errorsFor({ ...base, contactPreference: 'phone', phone: '555-CALL-NOW' })).toEqual([expect.stringMatching(/^phone:/)])
    expect(errorsFor({ ...base, contactPreference: 'phone', phone: '1234567890123456' })).toEqual([expect.stringMatching(/^phone:/)])
  })

  it('rejects a name with a link', () => {
    expect(errorsFor({ ...base, name: 'Pat https://spam.example', contactPreference: 'email', email: 'pat@example.com' }))
      .toEqual(['name: Name cannot contain links or markup'])
  })

  it('rejects a missing or overlong name', () => {
    expect(errorsFor({ username: 'host', contactPreference: 'email', email: 'pat@example.com' })).toEqual(['name: Your name is required'])
    expect(errorsFor({ ...base, name: 'a'.repeat(201), contactPreference: 'email', email: 'pat@example.com' })).toEqual(['name: Name is too long'])
  })

  it('accepts a long real name that the signup form limit would refuse', () => {
    const name = 'Maria '.repeat(20).trim()
    expect(validateInquiry({ ...base, name, contactPreference: 'email', email: 'pat@example.com' }).valid).toBe(true)
  })

  it('rejects a message that is too long or carries a script', () => {
    expect(errorsFor({ ...base, contactPreference: 'email', email: 'pat@example.com', message: 'a'.repeat(2001) }))
      .toEqual(['message: Message is too long'])
    expect(errorsFor({ ...base, contactPreference: 'email', email: 'pat@example.com', message: 'hi <script>x</script>' }))
      .toEqual(['message: Invalid content in message'])
  })

  it('rejects a contact preference that is not email, text or phone', () => {
    expect(errorsFor({ ...base, contactPreference: 'carrier pigeon', email: 'pat@example.com' }))
      .toEqual(['contactPreference: Choose email, text or phone call'])
    expect(errorsFor({ ...base, email: 'pat@example.com' })).toEqual(['contactPreference: Choose email, text or phone call'])
  })

  it('requires a username and a valid service id when one is given', () => {
    expect(errorsFor({ name: 'Pat', contactPreference: 'email', email: 'pat@example.com' })).toEqual(['username: Username is required'])
    expect(errorsFor({ ...base, contactPreference: 'email', email: 'pat@example.com', eventTypeId: 'svc-1' }))
      .toEqual(['eventTypeId: Invalid UUID format'])
  })

  it('accepts intake answers and trims them', () => {
    const result = validateInquiry({
      ...base,
      contactPreference: 'email',
      email: 'pat@example.com',
      eventTypeId: '11111111-1111-4111-8111-111111111111',
      message: '  Call after five.  ',
      intakeAnswers: [{ question: 'What do you need?', answer: ' A new site ' }],
    })
    expect(result.valid).toBe(true)
    expect(result.data?.intakeAnswers).toEqual([{ question: 'What do you need?', answer: 'A new site' }])
    expect(result.data?.message).toBe('Call after five.')
    expect(result.data?.eventTypeId).toBe('11111111-1111-4111-8111-111111111111')
  })

  it('rejects malformed intake answers', () => {
    expect(errorsFor({ ...base, contactPreference: 'email', email: 'pat@example.com', intakeAnswers: 'A new site' }))
      .toEqual(['intakeAnswers: Must be a list'])
    expect(errorsFor({ ...base, contactPreference: 'email', email: 'pat@example.com', intakeAnswers: [{ question: 'What?' }] }))
      .toEqual(['intakeAnswers: Each answer must have a question and an answer'])
  })

  it('reads the digits out of a formatted number', () => {
    expect(phoneDigits(' +44 (20) 7946.0958 ')).toBe('442079460958')
  })
})
