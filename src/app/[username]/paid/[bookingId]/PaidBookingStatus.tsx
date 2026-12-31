'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui'
import BookingConfirmation from '../../BookingConfirmation'
import type { PaidBookingState } from '@/app/api/bookings/[id]/payment-status/route'

const POLL_MS = 2000
const POLL_LIMIT_MS = 3 * 60 * 1000

interface PaidBookingStatusProps {
  username: string
  hostName: string
  bookingId: string
  sessionId: string
  initialState: PaidBookingState
  initialMeetLink: string | null
  initialLocation: string | null
  initialCalendarInvite: boolean
  eventType: { name: string; duration: number; locationType?: string }
  selectedSlot: { start: string; end: string; timezone?: string }
  attendeeName: string
  attendeeEmail: string
}

export default function PaidBookingStatus({
  username,
  hostName,
  bookingId,
  sessionId,
  initialState,
  initialMeetLink,
  initialLocation,
  initialCalendarInvite,
  eventType,
  selectedSlot,
  attendeeName,
  attendeeEmail,
}: PaidBookingStatusProps) {
  const [state, setState] = useState<PaidBookingState>(initialState)
  const [meetLink, setMeetLink] = useState<string | null>(initialMeetLink)
  const [location, setLocation] = useState<string | null>(initialLocation)
  const [calendarInvite, setCalendarInvite] = useState(initialCalendarInvite)
  const [waitedTooLong, setWaitedTooLong] = useState(false)

  // The webhook usually lands within a few seconds of the redirect. Until it
  // does, the database still says pending, so keep asking.
  useEffect(() => {
    if (state !== 'pending') return
    const startedAt = Date.now()
    let cancelled = false

    const timer = setInterval(async () => {
      if (Date.now() - startedAt > POLL_LIMIT_MS) {
        clearInterval(timer)
        setWaitedTooLong(true)
        return
      }
      try {
        const res = await fetch(`/api/bookings/${bookingId}/payment-status?session=${encodeURIComponent(sessionId)}`)
        if (!res.ok) return
        const data = await res.json()
        if (cancelled) return
        if (data.state && data.state !== 'pending') {
          setState(data.state)
          if (data.meetLink) setMeetLink(data.meetLink)
          if (data.location) setLocation(data.location)
          if (data.calendarInvite) setCalendarInvite(true)
          clearInterval(timer)
        }
      } catch {
        // Try again on the next tick
      }
    }, POLL_MS)

    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [state, bookingId, sessionId])

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-950 via-gray-900 to-gray-950 pt-4 sm:pt-0">
      <div className="max-w-xl mx-auto px-4 py-6 sm:py-16">
        {state === 'confirmed' && (
          <BookingConfirmation
            booking={{ id: bookingId, meetLink: meetLink || undefined, location: location || undefined }}
            eventType={eventType}
            selectedSlot={selectedSlot}
            attendeeName={attendeeName}
            attendeeEmail={attendeeEmail}
            hostName={hostName}
            calendarInvite={calendarInvite}
          />
        )}

        {state === 'pending' && (
          <Card variant="glass">
            <CardContent className="py-10 text-center space-y-4">
              {waitedTooLong ? (
                <>
                  <h2 className="text-xl font-semibold text-white">Still checking your payment</h2>
                  <p className="text-gray-400">
                    Stripe has not confirmed it yet. If your card was charged, your booking will be
                    confirmed by email as soon as it comes through. Nothing else is needed from you.
                  </p>
                </>
              ) : (
                <>
                  <Loader2 className="w-8 h-8 text-violet-400 animate-spin mx-auto" />
                  <h2 className="text-xl font-semibold text-white">Checking your payment</h2>
                  <p className="text-gray-400">This takes a few seconds. You can leave this page open.</p>
                </>
              )}
            </CardContent>
          </Card>
        )}

        {state === 'released' && (
          <Card variant="glass" className="border-amber-500/20">
            <CardContent className="py-10 text-center space-y-4">
              <h2 className="text-xl font-semibold text-white">This booking was not completed</h2>
              <p className="text-gray-400">
                The payment did not go through, so the time was released and nothing was booked or charged.
              </p>
              <Link href={`/${username}`} className="inline-block text-violet-400 hover:text-violet-300">
                Pick a time again
              </Link>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}
