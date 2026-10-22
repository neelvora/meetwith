'use client'

import { useMemo, useState } from 'react'
import { Calendar, Check, Inbox, Link as LinkIcon, Loader2, Mail, MessageSquare, Phone, RotateCcw, X } from 'lucide-react'
import { Card, CardContent } from '@/components/ui'
import { IntakeAnswers } from '@/components/IntakeAnswers'
import { channelLabel, contactDetail, contactHref, type ContactPreference } from '@/lib/inquiries/contact'

type InquiryStatus = 'new' | 'contacted' | 'closed'

export interface Inquiry {
  id: string
  name: string
  email?: string | null
  phone?: string | null
  contactPreference: ContactPreference
  message?: string | null
  intakeAnswers?: Array<{ question: string; answer: string }> | null
  status: InquiryStatus
  createdAt: string
  serviceName?: string | null
}

interface InquiriesClientProps {
  inquiries: Inquiry[]
  timezone: string
}

type FilterType = InquiryStatus | 'all'

const FILTERS: Array<{ key: FilterType; label: string }> = [
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'closed', label: 'Closed' },
  { key: 'all', label: 'All' },
]

const STATUS_BADGES: Record<InquiryStatus, { label: string; className: string }> = {
  new: { label: 'New', className: 'bg-violet-500/20 text-violet-400' },
  contacted: { label: 'Contacted', className: 'bg-green-500/20 text-green-400' },
  closed: { label: 'Closed', className: 'bg-gray-500/20 text-gray-400' },
}

export default function InquiriesClient({ inquiries: initialInquiries, timezone }: InquiriesClientProps) {
  const [inquiries, setInquiries] = useState(initialInquiries)
  const [filter, setFilter] = useState<FilterType>('new')
  const [updating, setUpdating] = useState<{ id: string; status: InquiryStatus } | null>(null)
  const [error, setError] = useState('')

  const filtered = useMemo(
    () => inquiries.filter(i => filter === 'all' || i.status === filter),
    [inquiries, filter]
  )

  const counts = useMemo(() => ({
    all: inquiries.length,
    new: inquiries.filter(i => i.status === 'new').length,
    contacted: inquiries.filter(i => i.status === 'contacted').length,
    closed: inquiries.filter(i => i.status === 'closed').length,
  }), [inquiries])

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

  async function setStatus(id: string, status: InquiryStatus) {
    setUpdating({ id, status })
    setError('')
    try {
      const res = await fetch(`/api/inquiries/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'Failed to update inquiry')
      }
      setInquiries(prev => prev.map(i => (i.id === id ? { ...i, status } : i)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update inquiry')
    } finally {
      setUpdating(null)
    }
  }

  const buttonClass = 'inline-flex items-center justify-center gap-2 px-4 py-2 max-lg:min-h-11 rounded-lg transition-colors text-sm font-medium disabled:opacity-50'

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-24 sm:pb-8">
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white mb-2">Inquiries</h1>
        <p className="text-gray-600 dark:text-gray-400">
          People who asked to be contacted instead of booking a time. Newest first.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 mb-6">
        {FILTERS.map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            className={`px-4 py-2 max-lg:min-h-11 rounded-lg text-sm font-medium transition-all ${
              filter === key
                ? 'bg-violet-500 text-white'
                : 'bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-white/10 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            {label}
            <span className={`ml-2 px-1.5 py-0.5 rounded text-xs ${filter === key ? 'bg-white/20' : 'bg-white/10'}`}>
              {counts[key]}
            </span>
          </button>
        ))}
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-sm" role="alert">
          {error}
        </div>
      )}

      {filtered.length === 0 ? (
        <Card variant="glass">
          <CardContent className="py-12 text-center">
            <div className="w-16 h-16 rounded-full bg-gray-100 dark:bg-white/5 flex items-center justify-center mx-auto mb-4">
              <Inbox className="w-8 h-8 text-gray-400 dark:text-gray-500" />
            </div>
            <h3 className="text-lg font-medium text-gray-900 dark:text-white">
              {inquiries.length === 0
                ? 'No inquiries yet.'
                : `No ${FILTERS.find(f => f.key === filter)?.label.toLowerCase()} inquiries.`}
            </h3>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {filtered.map((inquiry) => {
            const detail = contactDetail(inquiry)
            const badge = STATUS_BADGES[inquiry.status]
            const ChannelIcon = inquiry.contactPreference === 'email' ? Mail : inquiry.contactPreference === 'text' ? MessageSquare : Phone
            const busy = updating?.id === inquiry.id
            const spinning = (status: InquiryStatus) => busy && updating?.status === status

            return (
              <Card key={inquiry.id} variant="glass" className={inquiry.status === 'closed' ? 'opacity-60' : ''}>
                <CardContent>
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 mb-3">
                        <h3 className="text-lg font-semibold text-gray-900 dark:text-white truncate">{inquiry.name}</h3>
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium w-fit ${badge.className}`}>
                          {badge.label}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                        <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                          <ChannelIcon className="w-4 h-4 text-violet-500 dark:text-violet-400 shrink-0" />
                          <span className="shrink-0">{channelLabel(inquiry.contactPreference)}:</span>
                          <a href={contactHref(inquiry)} className="max-lg:py-3 max-lg:-my-3 text-violet-600 dark:text-violet-400 hover:text-violet-700 dark:hover:text-violet-300 truncate">
                            {detail}
                          </a>
                        </div>
                        <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                          <Calendar className="w-4 h-4 text-violet-500 dark:text-violet-400 shrink-0" />
                          <span>{formatDateTime(inquiry.createdAt)}</span>
                        </div>
                        {inquiry.contactPreference !== 'email' && inquiry.email && (
                          <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                            <Mail className="w-4 h-4 text-violet-500 dark:text-violet-400 shrink-0" />
                            <a href={`mailto:${inquiry.email}`} className="max-lg:py-3 max-lg:-my-3 text-violet-600 dark:text-violet-400 hover:text-violet-700 dark:hover:text-violet-300 truncate">
                              {inquiry.email}
                            </a>
                          </div>
                        )}
                        {inquiry.serviceName && (
                          <div className="flex items-center gap-2 text-gray-600 dark:text-gray-400">
                            <LinkIcon className="w-4 h-4 text-violet-500 dark:text-violet-400 shrink-0" />
                            <span className="truncate">Looked at {inquiry.serviceName}</span>
                          </div>
                        )}
                      </div>

                      {inquiry.message && (
                        <div className="mt-3 p-3 rounded-lg bg-gray-100 dark:bg-white/5 text-sm text-gray-600 dark:text-gray-400 whitespace-pre-wrap">
                          <span className="text-gray-400 dark:text-gray-500">Message:</span> {inquiry.message}
                        </div>
                      )}

                      <IntakeAnswers answers={inquiry.intakeAnswers} />
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2 lg:flex-col lg:w-auto">
                      {inquiry.status === 'new' && (
                        <button
                          onClick={() => setStatus(inquiry.id, 'contacted')}
                          disabled={busy}
                          className={`${buttonClass} bg-violet-500/20 text-violet-400 hover:bg-violet-500/30`}
                        >
                          {spinning('contacted') ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                          Mark contacted
                        </button>
                      )}
                      {inquiry.status !== 'closed' ? (
                        <button
                          onClick={() => setStatus(inquiry.id, 'closed')}
                          disabled={busy}
                          className={`${buttonClass} bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-white/10`}
                        >
                          {spinning('closed') ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
                          Close
                        </button>
                      ) : (
                        <button
                          onClick={() => setStatus(inquiry.id, 'new')}
                          disabled={busy}
                          className={`${buttonClass} bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-white/10`}
                        >
                          {spinning('new') ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                          Reopen
                        </button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
