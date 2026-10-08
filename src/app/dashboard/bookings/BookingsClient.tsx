'use client'

import { useState, useMemo } from 'react'
import { Calendar, Clock, Mail, User, Video, ExternalLink, X, Loader2, AlertTriangle, Filter, Copy, Check, Sparkles, FileText, RefreshCw, CalendarX } from 'lucide-react'
import { Card, CardContent, Button } from '@/components/ui'

interface Booking {
  id: string
  attendeeName: string
  attendeeEmail: string
  startTime: string
  endTime: string
  duration: number
  status: 'pending' | 'confirmed' | 'cancelled' | 'completed'
  paymentStatus?: 'pending' | 'succeeded' | 'failed' | 'refunded' | 'expired' | null
  location?: string | null
  notes?: string | null
  intakeAnswers?: Array<{ question: string; answer: string }> | null
  createdAt: string
  followUpDraft?: string | null
  externalEventId?: string | null
  externalStatus?: 'created' | 'failed' | 'not_applicable' | null
  externalError?: string | null
  eventType: {
    id: string
    name: string
    color: string
  } | null
}

interface BookingsClientProps {
  bookings: Booking[]
  timezone: string
}

type FilterType = 'all' | 'upcoming' | 'past' | 'cancelled' | 'sync-issues'

export default function BookingsClient({ bookings: initialBookings, timezone }: BookingsClientProps) {
  const [bookings, setBookings] = useState(initialBookings)
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const [showCancelModal, setShowCancelModal] = useState<string | null>(null)
  const [filter, setFilter] = useState<FilterType>('upcoming')
  const [isLoading, setIsLoading] = useState(false)
  const [showFollowUpModal, setShowFollowUpModal] = useState<string | null>(null)
  const [copiedFollowUp, setCopiedFollowUp] = useState(false)
  const [retryingId, setRetryingId] = useState<string | null>(null)

  const filteredBookings = useMemo(() => {
    const now = new Date()
    return bookings.filter(b => {
      const bookingDate = new Date(b.startTime)
      switch (filter) {
        case 'upcoming':
          return b.status === 'confirmed' && bookingDate >= now
        case 'past':
          return b.status === 'confirmed' && bookingDate < now
        case 'cancelled':
          return b.status === 'cancelled'
        case 'sync-issues':
          return b.externalStatus === 'failed' || b.externalStatus === 'not_applicable'
        case 'all':
        default:
          return true
      }
    })
  }, [bookings, filter])

  const filterCounts = useMemo(() => {
    const now = new Date()
    return {
      all: bookings.length,
      upcoming: bookings.filter(b => b.status === 'confirmed' && new Date(b.startTime) >= now).length,
      past: bookings.filter(b => b.status === 'confirmed' && new Date(b.startTime) < now).length,
      cancelled: bookings.filter(b => b.status === 'cancelled').length,
      'sync-issues': bookings.filter(b => b.externalStatus === 'failed' || b.externalStatus === 'not_applicable').length,
    }
  }, [bookings])

  function formatDateTime(isoString: string): string {
    return new Date(isoString).toLocaleString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: timezone,
    })
  }

  function formatTime(isoString: string): string {
    return new Date(isoString).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: timezone,
    })
  }

  async function handleCancel(bookingId: string) {
    setCancellingId(bookingId)
    try {
      const res = await fetch(`/api/bookings/${bookingId}`, {
        method: 'DELETE',
      })

      if (res.ok) {
        setBookings(prev => prev.map(b => 
          b.id === bookingId ? { ...b, status: 'cancelled' as const } : b
        ))
      } else {
        const data = await res.json()
        alert(data.error || 'Failed to cancel booking')
      }
    } catch (error) {
      console.error('Error cancelling booking:', error)
      alert('Failed to cancel booking')
    } finally {
      setCancellingId(null)
      setShowCancelModal(null)
    }
  }

  async function copyFollowUp(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedFollowUp(true)
      setTimeout(() => setCopiedFollowUp(false), 2000)
    } catch (error) {
      console.error('Failed to copy:', error)
    }
  }

  async function handleRetrySync(bookingId: string) {
    setRetryingId(bookingId)
    try {
      const res = await fetch(`/api/bookings/${bookingId}/retry-sync`, {
        method: 'POST',
      })

      const data = await res.json()

      if (res.ok && data.success) {
        setBookings(prev => prev.map(b => 
          b.id === bookingId 
            ? { 
                ...b, 
                externalStatus: 'created' as const, 
                externalError: null,
                externalEventId: data.calendarEventId,
                location: data.meetLink || b.location,
              } 
            : b
        ))
      } else {
        alert(data.error || 'Failed to sync calendar event')
      }
    } catch (error) {
      console.error('Error retrying sync:', error)
      alert('Failed to sync calendar event')
    } finally {
      setRetryingId(null)
    }
  }

  function isPast(dateStr: string): boolean {
    return new Date(dateStr) < new Date()
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white mb-2">Your Bookings</h1>
        <p className="text-gray-600 dark:text-gray-400">
          Manage your upcoming meetings and appointments
        </p>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2 mb-6">
        {([
          { key: 'upcoming' as const, label: 'Upcoming', highlight: false },
          { key: 'past' as const, label: 'Past', highlight: false },
          { key: 'cancelled' as const, label: 'Cancelled', highlight: false },
          { key: 'sync-issues' as const, label: 'Sync Issues', highlight: true },
          { key: 'all' as const, label: 'All', highlight: false },
        ]).map(({ key, label, highlight }) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
              filter === key
                ? key === 'sync-issues' ? 'bg-amber-500 text-white' : 'bg-violet-500 text-white'
                : highlight && filterCounts[key] > 0
                  ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30 hover:bg-amber-500/30'
                  : 'bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-white/10 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            {key === 'sync-issues' && filterCounts[key] > 0 && <CalendarX className="w-3.5 h-3.5 inline mr-1.5" />}
            {label}
            <span className={`ml-2 px-1.5 py-0.5 rounded text-xs ${
              filter === key ? 'bg-white/20' : 'bg-white/10'
            }`}>
              {filterCounts[key]}
            </span>
          </button>
        ))}
      </div>

      {/* Loading Skeleton */}
      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map(i => (
            <Card key={i} variant="glass">
              <CardContent className="p-6">
                <div className="animate-pulse">
                  <div className="flex items-center gap-4 mb-4">
                    <div className="h-6 w-32 bg-gray-200 dark:bg-white/10 rounded" />
                    <div className="h-5 w-20 bg-gray-200 dark:bg-white/10 rounded-full" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="h-4 w-24 bg-gray-200 dark:bg-white/10 rounded" />
                    <div className="h-4 w-32 bg-gray-200 dark:bg-white/10 rounded" />
                    <div className="h-4 w-28 bg-gray-200 dark:bg-white/10 rounded" />
                    <div className="h-4 w-36 bg-gray-200 dark:bg-white/10 rounded" />
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : filteredBookings.length === 0 ? (
        <Card variant="glass">
          <CardContent className="py-12 text-center">
            <div className="w-16 h-16 rounded-full bg-gray-100 dark:bg-white/5 flex items-center justify-center mx-auto mb-4">
              <Filter className="w-8 h-8 text-gray-400 dark:text-gray-500" />
            </div>
            <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">
              {filter === 'upcoming' ? 'No upcoming bookings' :
               filter === 'past' ? 'No past bookings' :
               filter === 'cancelled' ? 'No cancelled bookings' :
               filter === 'sync-issues' ? 'No sync issues' :
               'No bookings yet'}
            </h3>
            <p className="text-gray-500 dark:text-gray-400 max-w-md mx-auto">
              {filter === 'upcoming' 
                ? 'When someone books a meeting with you, it will appear here.'
                : filter === 'sync-issues'
                  ? 'All your bookings are synced to Google Calendar.'
                  : 'Try selecting a different filter.'}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {filteredBookings.map((booking) => {
            const past = isPast(booking.startTime)
            const cancelled = booking.status === 'cancelled'
            const awaitingPayment = booking.status === 'pending'
            const hasSyncIssue = !awaitingPayment && (booking.externalStatus === 'failed' || booking.externalStatus === 'not_applicable')
            
            return (
              <Card 
                key={booking.id} 
                variant="glass" 
                className={`transition-all ${cancelled ? 'opacity-60' : ''} ${hasSyncIssue && !cancelled ? 'border-amber-500/30' : ''} ${!cancelled && !past ? 'hover:border-white/20' : ''}`}
              >
                <CardContent className="p-4 sm:p-6">
                  {awaitingPayment && (
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-violet-500/10 border border-violet-500/30 mb-4">
                      <Clock className="w-5 h-5 text-violet-400 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-violet-300">Awaiting payment</p>
                        <p className="text-xs text-violet-400/70 mt-0.5">
                          {booking.paymentStatus === 'failed'
                            ? 'A card was declined. The time stays held until the visitor pays or the hold runs out.'
                            : 'The time is held until the visitor pays or the hold runs out.'}
                        </p>
                      </div>
                    </div>
                  )}
                  {/* Sync Issue Banner */}
                  {hasSyncIssue && !cancelled && (
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 mb-4">
                      <CalendarX className="w-5 h-5 text-amber-400 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-amber-300">
                          {booking.externalStatus === 'not_applicable' 
                            ? 'Not synced to Google Calendar'
                            : 'Failed to sync to Google Calendar'}
                        </p>
                        {booking.externalError && (
                          <p className="text-xs text-amber-400/70 mt-0.5 truncate">{booking.externalError}</p>
                        )}
                        {booking.externalStatus === 'not_applicable' && (
                          <p className="text-xs text-amber-400/70 mt-0.5">No default calendar was configured when this booking was created.</p>
                        )}
                      </div>
                      <button
                        onClick={() => handleRetrySync(booking.id)}
                        disabled={retryingId === booking.id}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-white text-sm font-medium hover:bg-amber-600 transition-colors disabled:opacity-50 shrink-0"
                      >
                        {retryingId === booking.id ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            Syncing...
                          </>
                        ) : (
                          <>
                            <RefreshCw className="w-4 h-4" />
                            Retry Sync
                          </>
                        )}
                      </button>
                    </div>
                  )}
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 mb-3">
                        <h3 className={`text-lg font-semibold ${cancelled ? 'text-gray-400 line-through' : 'text-white'} truncate`}>
                          {booking.eventType?.name || 'Meeting'}
                        </h3>
                        {cancelled ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-500/20 text-red-400 w-fit">
                            Cancelled
                          </span>
                        ) : past ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-500/20 text-gray-400 w-fit">
                            Past
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-500/20 text-green-400 w-fit">
                            Confirmed
                          </span>
                        )}
                      </div>
                      
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                        <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                          <User className="w-4 h-4 text-violet-500 dark:text-violet-400 shrink-0" />
                          <span className="truncate">{booking.attendeeName}</span>
                        </div>
                        <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                          <Mail className="w-4 h-4 text-violet-500 dark:text-violet-400 shrink-0" />
                          <a href={`mailto:${booking.attendeeEmail}`} className="text-violet-600 dark:text-violet-400 hover:text-violet-700 dark:hover:text-violet-300 truncate">
                            {booking.attendeeEmail}
                          </a>
                        </div>
                        <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                          <Calendar className="w-4 h-4 text-violet-500 dark:text-violet-400 shrink-0" />
                          <span>{formatDateTime(booking.startTime)}</span>
                        </div>
                        <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                          <Clock className="w-4 h-4 text-violet-500 dark:text-violet-400 shrink-0" />
                          <span>{booking.duration} min ({formatTime(booking.startTime)} - {formatTime(booking.endTime)})</span>
                        </div>
                      </div>
                      
                      {booking.notes && (
                        <div className="mt-3 p-3 rounded-lg bg-gray-100 dark:bg-white/5 text-sm text-gray-600 dark:text-gray-400">
                          <span className="text-gray-400 dark:text-gray-500">Notes:</span> {booking.notes}
                        </div>
                      )}

                      {booking.intakeAnswers && booking.intakeAnswers.length > 0 && (
                        <div className="mt-3 p-3 rounded-lg bg-gray-100 dark:bg-white/5 text-sm" data-testid="intake-answers">
                          <p className="text-gray-400 dark:text-gray-500 mb-1">What they told us</p>
                          <ul className="space-y-1">
                            {booking.intakeAnswers.map((item, i) => (
                              <li key={i} className="text-gray-600 dark:text-gray-400">
                                <span className="text-gray-500 dark:text-gray-500">{item.question}</span>{' '}
                                <span className="text-gray-900 dark:text-white">{item.answer}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                    
                    {!cancelled && !past && (
                      <div className="flex flex-col sm:flex-row gap-2 lg:flex-col lg:w-auto">
                        {booking.location && (
                          <a
                            href={booking.location}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-violet-500/20 text-violet-400 hover:bg-violet-500/30 transition-colors text-sm font-medium"
                          >
                            <Video className="w-4 h-4" />
                            Join Meet
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        <button
                          onClick={() => setShowCancelModal(booking.id)}
                          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors text-sm font-medium"
                        >
                          <X className="w-4 h-4" />
                          Cancel
                        </button>
                      </div>
                    )}
                    
                    {/* Show Follow-up button for past completed bookings */}
                    {!cancelled && past && booking.followUpDraft && (
                      <div className="flex flex-col sm:flex-row gap-2 lg:flex-col lg:w-auto">
                        <button
                          onClick={() => setShowFollowUpModal(booking.id)}
                          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-violet-500/20 text-violet-400 hover:bg-violet-500/30 transition-colors text-sm font-medium"
                        >
                          <FileText className="w-4 h-4" />
                          View Follow-up
                        </button>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {showCancelModal && (
        <div className="fixed inset-0 bg-black/30 dark:bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <Card variant="glass" className="max-w-md w-full">
            <CardContent className="p-6">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-full bg-red-500/20 flex items-center justify-center">
                  <AlertTriangle className="w-5 h-5 text-red-400" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Cancel Booking?</h3>
              </div>
              <p className="text-gray-600 dark:text-gray-400 mb-6">
                Are you sure you want to cancel this booking? The attendee will be notified via email and the calendar event will be removed.
              </p>
              <div className="flex flex-col sm:flex-row gap-3">
                <Button
                  variant="secondary"
                  onClick={() => setShowCancelModal(null)}
                  className="flex-1"
                  disabled={cancellingId === showCancelModal}
                >
                  Keep Booking
                </Button>
                <Button
                  onClick={() => handleCancel(showCancelModal)}
                  disabled={cancellingId === showCancelModal}
                  className="flex-1 bg-red-500 hover:bg-red-600"
                >
                  {cancellingId === showCancelModal ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Cancelling...
                    </>
                  ) : (
                    'Yes, Cancel'
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Follow-up Email Draft Modal */}
      {showFollowUpModal && (
        <div className="fixed inset-0 bg-black/30 dark:bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <Card variant="glass" className="max-w-2xl w-full max-h-[80vh] overflow-hidden">
            <CardContent className="p-6">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-violet-500/20 flex items-center justify-center">
                    <FileText className="w-5 h-5 text-violet-400" />
                  </div>
                  <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Follow-up Email Draft</h3>
                </div>
                <button
                  onClick={() => {
                    setShowFollowUpModal(null)
                    setCopiedFollowUp(false)
                  }}
                  className="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="text-gray-600 dark:text-gray-400 text-sm mb-4">
                AI-generated follow-up email draft based on your meeting. Copy and customize before sending.
              </p>
              <div className="bg-gray-100 dark:bg-white/5 rounded-lg p-4 max-h-[50vh] overflow-y-auto mb-4">
                <pre className="text-gray-700 dark:text-gray-300 text-sm whitespace-pre-wrap font-sans">
                  {bookings.find(b => b.id === showFollowUpModal)?.followUpDraft || 'No follow-up draft available.'}
                </pre>
              </div>
              <div className="flex justify-end gap-3">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setShowFollowUpModal(null)
                    setCopiedFollowUp(false)
                  }}
                >
                  Close
                </Button>
                <Button
                  onClick={() => copyFollowUp(bookings.find(b => b.id === showFollowUpModal)?.followUpDraft || '')}
                  className="bg-violet-500 hover:bg-violet-600"
                >
                  {copiedFollowUp ? (
                    <>
                      <Check className="w-4 h-4 mr-2" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 mr-2" />
                      Copy to Clipboard
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}
