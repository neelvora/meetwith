'use client'

import { useState, useEffect, useRef } from 'react'
import Image from 'next/image'
import { ArrowLeft, CheckCircle, Globe } from 'lucide-react'
import { Card, CardContent, Button } from '@/components/ui'
import { describeServicePrice } from '@/lib/payments/price'
import { suggestService, type ChosenOption, type ServiceSuggestion } from '@/lib/intake/suggest'
import EventTypeCard from './EventTypeCard'
import TimeSlotPicker from './TimeSlotPicker'
import BookingForm from './BookingForm'
import BookingConfirmation from './BookingConfirmation'
import InquiryForm, { type SentInquiry } from './InquiryForm'
import { reachPhrase } from '@/lib/inquiries/contact'

export interface EventType {
  id: string
  slug: string
  name: string
  description: string
  duration: number
  color: string
  locationType?: string
  isPaid?: boolean
  priceCents?: number | null
  currency?: string
  deliverable?: string
  deliveryTime?: string
  monthlyFeeCents?: number | null
}

export function describePrice(eventType: EventType): string | null {
  return describeServicePrice(eventType)
}

export interface IntakeQuestion {
  id: string
  prompt: string
  options: Array<{
    id: string
    label: string
    eventTypeId: string | null
    reason: string | null
  }>
}

interface BookingClientProps {
  username: string
  user: {
    /** The business name when set, else the owner's name */
    name: string
    businessName?: string | null
    username?: string
    image?: string | null
    welcomeMessage: string
  }
  eventTypes: EventType[]
  intakeQuestions?: IntakeQuestion[]
  notice?: string
  /** The service a short link opens, by slug. An unknown slug is ignored. */
  initialServiceSlug?: string
  /** The ref from the URL, sent with the page's analytics events. */
  linkRef?: string
  /** The same ref when it is shaped like a link code, sent with a booking or inquiry. */
  linkCode?: string
}

type BookingStep = 'intake' | 'suggestion' | 'select-event' | 'select-time' | 'enter-details' | 'confirmed' | 'inquiry' | 'inquiry-sent'

interface SelectedSlot {
  date: string
  start: string
  end: string
  timezone: string
}

// Track analytics event (fire-and-forget, non-blocking)
function trackEvent(username: string, eventType: string, eventData?: Record<string, unknown>) {
  fetch('/api/analytics/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, eventType, eventData }),
  }).catch(() => {}) // Silently ignore errors
}

export default function BookingClient({
  username,
  user,
  eventTypes,
  intakeQuestions = [],
  notice,
  initialServiceSlug,
  linkRef,
  linkCode,
}: BookingClientProps) {
  // A link to one service opens its times straight away; Back from there
  // goes to the full list
  const [linkedService] = useState<EventType | null>(() =>
    !notice && initialServiceSlug ? eventTypes.find(et => et.slug === initialServiceSlug) ?? null : null
  )
  // A visitor coming back from a cancelled payment already went through the
  // questions, so they land on the list where the notice is shown
  const [step, setStep] = useState<BookingStep>(
    linkedService ? 'select-time' : intakeQuestions.length > 0 && !notice ? 'intake' : 'select-event'
  )
  const [ref] = useState(linkRef)
  const [questionIndex, setQuestionIndex] = useState(0)
  const [chosen, setChosen] = useState<ChosenOption[]>([])
  const [suggestion, setSuggestion] = useState<ServiceSuggestion<EventType> | null>(null)
  const [noMatch, setNoMatch] = useState(false)
  const [cameFrom, setCameFrom] = useState<'select-event' | 'suggestion'>('select-event')
  const [inquiryFrom, setInquiryFrom] = useState<'select-event' | 'suggestion'>('select-event')
  const [sentInquiry, setSentInquiry] = useState<SentInquiry | null>(null)
  const hasTrackedIntake = useRef(false)
  const [selectedEventType, setSelectedEventType] = useState<EventType | null>(linkedService)
  const [selectedSlot, setSelectedSlot] = useState<SelectedSlot | null>(null)
  const [bookingId, setBookingId] = useState<string | null>(null)
  const [meetLink, setMeetLink] = useState<string | null>(null)
  const [location, setLocation] = useState<string | null>(null)
  const [calendarInvite, setCalendarInvite] = useState(false)
  const [attendeeInfo, setAttendeeInfo] = useState({ name: '', email: '' })
  const hasTrackedPageView = useRef(false)
  const [displayTimezone, setDisplayTimezone] = useState(() => {
    // Try to detect user's timezone
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone
    } catch {
      return 'America/Chicago'
    }
  })

  // Track page view on mount (once)
  useEffect(() => {
    if (!hasTrackedPageView.current) {
      hasTrackedPageView.current = true
      trackEvent(username, 'page_view', { eventTypesCount: eventTypes.length, ...(ref ? { ref } : {}) })
    }
  }, [username, eventTypes.length, ref])

  // Each step opens at the top, so its heading and Back button are not left
  // scrolled under the nav from the step before
  useEffect(() => {
    if (window.scrollY > 0) window.scrollTo(0, 0)
  }, [step])

  function handleSelectEventType(eventType: EventType, from: 'select-event' | 'suggestion' = 'select-event') {
    setSelectedEventType(eventType)
    setCameFrom(from)
    setStep('select-time')
  }

  function handleChooseOption(option: IntakeQuestion['options'][number]) {
    if (!hasTrackedIntake.current) {
      hasTrackedIntake.current = true
      trackEvent(username, 'intake_started', { questionCount: intakeQuestions.length, ...(ref ? { ref } : {}) })
    }

    const answers = [...chosen.slice(0, questionIndex), option]
    setChosen(answers)

    if (questionIndex < intakeQuestions.length - 1) {
      setQuestionIndex(questionIndex + 1)
      return
    }

    const picked = suggestService(answers, eventTypes)
    setSuggestion(picked)
    if (picked) {
      setNoMatch(false)
      setStep('suggestion')
    } else {
      setNoMatch(true)
      setStep('select-event')
    }
  }

  function handleIntakeBack() {
    if (questionIndex > 0) {
      setQuestionIndex(questionIndex - 1)
      setChosen(chosen.slice(0, questionIndex))
    }
  }

  function handleSuggestionBack() {
    setQuestionIndex(intakeQuestions.length - 1)
    setStep('intake')
  }

  function restartIntake() {
    setChosen([])
    setQuestionIndex(0)
    setSuggestion(null)
    setNoMatch(false)
    setStep('intake')
  }

  function showAllServices() {
    setNoMatch(false)
    setStep('select-event')
  }

  function startInquiry(from: 'select-event' | 'suggestion') {
    setInquiryFrom(from)
    setStep('inquiry')
  }

  function handleInquirySent(inquiry: SentInquiry) {
    setSentInquiry(inquiry)
    setStep('inquiry-sent')
  }

  const intakeAnswers = chosen.map((option, index) => ({
    question: intakeQuestions[index]?.prompt || '',
    answer: option.label,
  })).filter(a => a.question)

  function handleSelectSlot(slot: SelectedSlot) {
    setSelectedSlot(slot)
    setDisplayTimezone(slot.timezone)
    // Track slot selection
    trackEvent(username, 'slot_selected', {
      eventTypeId: selectedEventType?.id,
      date: slot.date,
      timezone: slot.timezone,
    })
    setStep('enter-details')
  }

  function handleBookingSuccess(booking: { id: string; meetLink?: string; location?: string; calendarInvite: boolean; attendeeName: string; attendeeEmail: string }) {
    setBookingId(booking.id)
    setCalendarInvite(booking.calendarInvite)
    if (booking.meetLink) {
      setMeetLink(booking.meetLink)
    }
    setLocation(booking.location || null)
    setAttendeeInfo({ name: booking.attendeeName, email: booking.attendeeEmail })
    setStep('confirmed')
  }

  function handleBack() {
    if (step === 'select-time') {
      setStep(cameFrom)
      setSelectedEventType(null)
    } else if (step === 'enter-details') {
      setStep('select-time')
      setSelectedSlot(null)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-950 via-gray-900 to-gray-950 pt-4 sm:pt-0">
      <div className="max-w-xl mx-auto px-4 pt-6 pb-24 sm:py-16">
        {/* Profile Header - always visible */}
        <div className="text-center mb-6 sm:mb-8">
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-gradient-to-br from-violet-500 to-purple-600 mx-auto mb-3 sm:mb-4 flex items-center justify-center text-xl sm:text-2xl font-bold text-white overflow-hidden">
            {user.image ? (
              <Image
                src={user.image}
                alt={user.name}
                width={80}
                height={80}
                unoptimized
                className="w-full h-full object-cover"
              />
            ) : (
              user.name.charAt(0)
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-white mb-1">{user.name}</h1>
          {step === 'select-event' && (
            <p className="text-gray-400 text-sm max-w-md mx-auto px-4">{user.welcomeMessage}</p>
          )}
        </div>

        {notice && step === 'select-event' && (
          <Card variant="glass" className="border-amber-500/20 mb-6">
            <CardContent className="py-4 text-center">
              <p className="text-sm text-gray-300">{notice}</p>
            </CardContent>
          </Card>
        )}

        {/* Step: Intake questions, one at a time */}
        {step === 'intake' && intakeQuestions[questionIndex] && (
          <div className="space-y-6">
            <Card variant="glass">
              <CardContent className="p-5">
                <p className="text-xs text-gray-500 mb-2">
                  Question {questionIndex + 1} of {intakeQuestions.length}
                </p>
                <h2 className="text-lg font-semibold text-white mb-4">{intakeQuestions[questionIndex].prompt}</h2>
                <div className="space-y-2">
                  {intakeQuestions[questionIndex].options.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => handleChooseOption(option)}
                      className={`w-full text-left px-4 py-3 rounded-xl border transition-all ${
                        chosen[questionIndex]?.id === option.id
                          ? 'bg-violet-500/20 border-violet-500/50 text-white'
                          : 'bg-white/5 border-white/10 text-gray-200 hover:border-violet-500/50 hover:bg-white/10'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>
            <div className="flex items-center justify-between gap-4 text-sm">
              {questionIndex > 0 ? (
                <button
                  type="button"
                  onClick={handleIntakeBack}
                  className="flex items-center gap-1 min-h-11 text-gray-400 hover:text-white transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
              ) : <span />}
              <button
                type="button"
                onClick={showAllServices}
                className="min-h-11 text-violet-400 hover:text-violet-300 transition-colors"
              >
                Skip the questions and see every service
              </button>
            </div>
          </div>
        )}

        {/* Step: One suggested service */}
        {step === 'suggestion' && suggestion && (
          <div className="space-y-4">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={handleSuggestionBack}
                className="p-3 rounded-lg hover:bg-white/10 transition-colors"
                aria-label="Back to the questions"
              >
                <ArrowLeft className="w-5 h-5 text-gray-400" />
              </button>
              <h2 className="text-xl font-semibold text-white">Our suggestion for you</h2>
            </div>
            <EventTypeCard
              eventType={suggestion.eventType}
              onSelect={(eventType) => handleSelectEventType(eventType, 'suggestion')}
            />
            <p className="text-sm text-gray-300" data-testid="suggestion-reason">{suggestion.reason}</p>
            <Button className="w-full min-h-11" onClick={() => handleSelectEventType(suggestion.eventType, 'suggestion')}>
              Book this
            </Button>
            <div className="text-center">
              <button
                type="button"
                onClick={showAllServices}
                className="min-h-11 text-sm text-violet-400 hover:text-violet-300 transition-colors"
              >
                See all services
              </button>
            </div>
            <p className="text-center text-sm">
              <button
                type="button"
                onClick={() => startInquiry('suggestion')}
                className="min-h-11 text-violet-400 hover:text-violet-300 underline underline-offset-2"
              >
                Rather not book a time? Ask us to get in touch instead.
              </button>
            </p>
          </div>
        )}

        {/* Step: Select Event Type */}
        {step === 'select-event' && (
          <div className="space-y-4">
            {noMatch && (
              <p className="text-sm text-gray-300 text-center">
                We could not narrow it down from your answers. Here is everything we offer.
              </p>
            )}
            {eventTypes.map((eventType) => (
              <EventTypeCard key={eventType.id} eventType={eventType} onSelect={handleSelectEventType} />
            ))}
            {intakeQuestions.length > 0 && (
              <p className="text-center text-sm">
                <button
                  type="button"
                  onClick={restartIntake}
                  className="min-h-11 text-violet-400 hover:text-violet-300 underline underline-offset-2"
                >
                  Not sure which one? Answer the questions instead
                </button>
              </p>
            )}
            <p className="text-center text-sm">
              <button
                type="button"
                onClick={() => startInquiry('select-event')}
                className="min-h-11 text-violet-400 hover:text-violet-300 underline underline-offset-2"
              >
                Not ready to book? Ask us to get in touch instead.
              </button>
            </p>
          </div>
        )}

        {/* Step: Ask to be contacted instead of booking a time */}
        {step === 'inquiry' && (
          <InquiryForm
            username={username}
            hostName={user.name}
            eventTypeId={suggestion?.eventType.id ?? null}
            intakeAnswers={intakeAnswers}
            linkCode={linkCode}
            onBack={() => setStep(inquiryFrom)}
            onSuccess={handleInquirySent}
          />
        )}

        {step === 'inquiry-sent' && sentInquiry && (
          <Card variant="glass">
            <CardContent className="p-6 text-center space-y-4">
              <CheckCircle className="w-10 h-10 text-green-400 mx-auto" />
              <p className="text-white" data-testid="inquiry-sent">
                Got it. We will reach out {reachPhrase(sentInquiry)}.
              </p>
              <button
                type="button"
                onClick={showAllServices}
                className="min-h-11 text-sm text-violet-400 hover:text-violet-300 underline underline-offset-2"
              >
                Back to the services
              </button>
            </CardContent>
          </Card>
        )}

        {/* Step: Select Time Slot */}
        {step === 'select-time' && selectedEventType && (
          <TimeSlotPicker
            username={username}
            eventType={selectedEventType}
            onBack={handleBack}
            onBook={handleSelectSlot}
          />
        )}

        {/* Step: Enter Details */}
        {step === 'enter-details' && selectedEventType && selectedSlot && (
          <BookingForm
            username={username}
            eventType={selectedEventType}
            selectedSlot={selectedSlot}
            hostName={user.name}
            intakeAnswers={intakeAnswers}
            linkCode={linkCode}
            onBack={handleBack}
            onSuccess={handleBookingSuccess}
          />
        )}

        {/* Step: Confirmation */}
        {step === 'confirmed' && selectedEventType && selectedSlot && bookingId && (
          <BookingConfirmation
            booking={{ id: bookingId, meetLink: meetLink || undefined, location: location || undefined }}
            eventType={selectedEventType}
            selectedSlot={selectedSlot}
            attendeeName={attendeeInfo.name}
            attendeeEmail={attendeeInfo.email}
            hostName={user.name}
            calendarInvite={calendarInvite}
          />
        )}

        {/* Footer */}
        {step !== 'confirmed' && (
          <div className="text-center mt-8 sm:mt-12 text-gray-500 text-sm">
            <p className="flex items-center justify-center gap-2">
              <Globe className="w-4 h-4" />
              {displayTimezone.replace(/_/g, ' ')}
            </p>
            <p className="mt-4">
              Powered by{' '}
              <a href="https://meetwith.dev" className="text-violet-400 hover:text-violet-300">
                MeetWith
              </a>
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
