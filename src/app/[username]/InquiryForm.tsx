'use client'

import { useId, useRef, useState } from 'react'
import { ArrowLeft, Loader2, Mail, Phone, Send, User } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { TurnstileWidget, type TurnstileHandle } from '@/components/TurnstileWidget'
import type { ContactPreference } from '@/lib/inquiries/contact'

export interface SentInquiry {
  name: string
  contactPreference: ContactPreference
  email?: string
  phone?: string
}

interface InquiryFormProps {
  username: string
  hostName: string
  eventTypeId?: string | null
  intakeAnswers?: Array<{ question: string; answer: string }>
  linkCode?: string
  onBack: () => void
  onSuccess: (inquiry: SentInquiry) => void
}

const CHANNELS: Array<{ value: ContactPreference; label: string }> = [
  { value: 'email', label: 'Email' },
  { value: 'text', label: 'Text' },
  { value: 'phone', label: 'Phone call' },
]

export default function InquiryForm({ username, hostName, eventTypeId, intakeAnswers, linkCode, onBack, onSuccess }: InquiryFormProps) {
  const [name, setName] = useState('')
  const [contactPreference, setContactPreference] = useState<ContactPreference | null>(null)
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const turnstileRef = useRef<TurnstileHandle | null>(null)
  const ids = useId()

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')

    if (!contactPreference) {
      setError('Choose how we should reach you.')
      return
    }

    // Only the detail for the chosen channel is sent, so a hidden field
    // left over from switching channels cannot block the submit
    const sent: SentInquiry = {
      name: name.trim(),
      contactPreference,
      email: contactPreference === 'email' ? email.trim() : undefined,
      phone: contactPreference === 'email' ? undefined : phone.trim(),
    }

    setLoading(true)
    try {
      const res = await fetch('/api/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          eventTypeId: eventTypeId || undefined,
          name: sent.name,
          contactPreference,
          email: sent.email,
          phone: sent.phone,
          message: message.trim() || undefined,
          intakeAnswers: intakeAnswers && intakeAnswers.length > 0 ? intakeAnswers : undefined,
          linkCode: linkCode || undefined,
          'cf-turnstile-response': turnstileToken,
        }),
      })

      const data = await res.json()

      if (!res.ok) {
        throw new Error(data.error || 'Your details could not be sent')
      }

      onSuccess(sent)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
      // The token was spent by the rejected attempt; a retry needs a fresh one
      turnstileRef.current?.reset()
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={onBack}
          className="p-3 rounded-lg hover:bg-white/10 transition-colors"
          aria-label="Back"
        >
          <ArrowLeft className="w-5 h-5 text-gray-400" />
        </button>
        <div>
          <h2 className="text-xl font-semibold text-white">Tell us how to reach you</h2>
          <p className="text-sm text-gray-400">No time slot needed. Leave your details and {hostName} will get in touch.</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor={`${ids}-name`} className="block text-sm font-medium text-gray-300 mb-2">
            Your name
          </label>
          <div className="relative">
            <User className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
            <Input
              id={`${ids}-name`}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              maxLength={200}
              required
              className="pl-10"
            />
          </div>
        </div>

        <fieldset>
          <legend className="block text-sm font-medium text-gray-300 mb-2">How should we reach you?</legend>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {CHANNELS.map((channel) => (
              <button
                key={channel.value}
                type="button"
                onClick={() => setContactPreference(channel.value)}
                aria-pressed={contactPreference === channel.value}
                className={`w-full text-left px-4 py-3 rounded-xl border transition-all ${
                  contactPreference === channel.value
                    ? 'bg-violet-500/20 border-violet-500/50 text-white'
                    : 'bg-white/5 border-white/10 text-gray-200 hover:border-violet-500/50 hover:bg-white/10'
                }`}
              >
                {channel.label}
              </button>
            ))}
          </div>
        </fieldset>

        {contactPreference === 'email' && (
          <div>
            <label htmlFor={`${ids}-email`} className="block text-sm font-medium text-gray-300 mb-2">
              Email address
            </label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
              <Input
                id={`${ids}-email`}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
                className="pl-10"
              />
            </div>
          </div>
        )}

        {(contactPreference === 'text' || contactPreference === 'phone') && (
          <div>
            <label htmlFor={`${ids}-phone`} className="block text-sm font-medium text-gray-300 mb-2">
              {contactPreference === 'text' ? 'Mobile number' : 'Phone number'}
            </label>
            <div className="relative">
              <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500" />
              <Input
                id={`${ids}-phone`}
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                autoComplete="tel"
                required
                className="pl-10"
              />
            </div>
          </div>
        )}

        <div>
          <label htmlFor={`${ids}-message`} className="block text-sm font-medium text-gray-300 mb-2">
            Anything you want to tell us (optional)
          </label>
          <textarea
            id={`${ids}-message`}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={3}
            maxLength={2000}
            className="w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-violet-500/50 focus:border-transparent resize-none"
          />
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-sm">
            {error}
          </div>
        )}

        <TurnstileWidget onVerify={setTurnstileToken} handleRef={turnstileRef} />

        <Button type="submit" disabled={loading} className="w-full min-h-11">
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Sending...
            </>
          ) : (
            <>
              <Send className="w-4 h-4 mr-2" />
              Send
            </>
          )}
        </Button>
      </form>
    </div>
  )
}
