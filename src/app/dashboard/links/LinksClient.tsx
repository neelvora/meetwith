'use client'

import { useState, useEffect } from 'react'
import Image from 'next/image'
import { Plus, X, Check, Loader2, Trash2, QrCode, Copy, Download } from 'lucide-react'
import { Button, Card, CardContent, Input } from '@/components/ui'

const MAX_LABEL_LENGTH = 80

interface LinkCounts {
  opens: number
  hits: number
  intakeStarts: number
  bookings: number
  inquiries: number
}

interface ShortLink {
  id: string
  code: string
  label: string
  event_type_id: string | null
  is_active: boolean
  short_url: string
  event_types: { name: string; slug: string } | null
  stats: LinkCounts
}

interface ServiceChoice {
  id: string
  name: string
  is_active: boolean
}

const selectClass = 'w-full px-4 py-3 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-300 dark:border-white/10 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent'

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

export default function LinksClient() {
  const [links, setLinks] = useState<ShortLink[]>([])
  const [services, setServices] = useState<ServiceChoice[]>([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notification, setNotification] = useState<{ type: 'success' | 'error', message: string } | null>(null)
  const [formData, setFormData] = useState({ label: '', event_type_id: '' })

  useEffect(() => {
    Promise.all([fetchLinks(), fetchServices()]).finally(() => setLoading(false))
  }, [])

  function notify(type: 'success' | 'error', message: string) {
    setNotification({ type, message })
    if (type === 'success') setTimeout(() => setNotification(null), 3000)
  }

  async function fetchLinks() {
    try {
      const res = await fetch('/api/links')
      const data = await res.json()
      // Shown as an empty list with an error, for example before the short
      // links migration has run
      if (!res.ok) {
        console.error('Error fetching links:', data.error)
        setNotification({ type: 'error', message: data.error || 'Your links could not be loaded' })
      }
      setLinks(data.links || [])
    } catch (error) {
      console.error('Error fetching links:', error)
      setNotification({ type: 'error', message: 'Your links could not be loaded' })
    }
  }

  async function fetchServices() {
    try {
      const res = await fetch('/api/event-types')
      const data = await res.json()
      setServices((data.eventTypes || []).map((et: ServiceChoice) => ({ id: et.id, name: et.name, is_active: et.is_active })))
    } catch (error) {
      console.error('Error fetching event types:', error)
    }
  }

  function openCreateModal() {
    setFormData({ label: '', event_type_id: '' })
    setShowModal(true)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setNotification(null)

    try {
      const res = await fetch('/api/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: formData.label, event_type_id: formData.event_type_id || null }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'The link could not be made')
      }

      await fetchLinks()
      setShowModal(false)
      notify('success', 'Link made.')
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'The link could not be made')
    } finally {
      setSaving(false)
    }
  }

  async function toggleActive(link: ShortLink) {
    try {
      const res = await fetch(`/api/links/${link.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: !link.is_active }),
      })
      if (!res.ok) throw new Error('Failed to update')
      await fetchLinks()
      notify('success', link.is_active ? 'Link turned off. The code now shows a not found page.' : 'Link turned back on.')
    } catch {
      notify('error', 'Failed to update the link')
    }
  }

  async function handleDelete(link: ShortLink) {
    if (!confirm(`Delete "${link.label}"? The printed code will stop working and its counts go with it.`)) return

    try {
      const res = await fetch(`/api/links/${link.id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to delete')
      await fetchLinks()
      notify('success', 'Link deleted.')
    } catch {
      notify('error', 'Failed to delete the link')
    }
  }

  async function copyLink(link: ShortLink) {
    try {
      await navigator.clipboard.writeText(link.short_url)
      notify('success', 'Link copied.')
    } catch {
      notify('error', 'The link could not be copied. Select it and copy it by hand.')
    }
  }

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-violet-400" />
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-24 sm:pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white mb-2">Links and QR codes</h1>
          <p className="text-gray-600 dark:text-gray-400 text-sm sm:text-base">
            One link per card or campaign. Each one shows how many people opened it and how many started the questions.
          </p>
        </div>
        <Button onClick={openCreateModal} className="w-full sm:w-auto shrink-0 max-lg:min-h-11">
          <Plus className="w-4 h-4 mr-2" />
          New Link
        </Button>
      </div>

      {/* Notification */}
      {notification && (
        <div className={`mb-6 p-4 rounded-lg ${
          notification.type === 'success'
            ? 'bg-green-500/20 border border-green-500/30 text-green-400'
            : 'bg-red-500/20 border border-red-500/30 text-red-400'
        }`} role="status">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4" />
            {notification.message}
          </div>
        </div>
      )}

      {/* Link List */}
      <div className="space-y-4">
        {links.length === 0 ? (
          <Card variant="bordered" className="border-dashed">
            <CardContent className="flex flex-col items-center justify-center py-12 text-center">
              <div className="w-12 h-12 rounded-full bg-violet-500/10 flex items-center justify-center mb-4">
                <QrCode className="w-6 h-6 text-violet-400" />
              </div>
              <h3 className="font-semibold text-gray-900 dark:text-white mb-1">No Links Yet</h3>
              <p className="text-sm text-gray-500 dark:text-gray-500 max-w-xs mb-4">
                Make one for each card or campaign you hand out, then print its QR code.
              </p>
              <Button onClick={openCreateModal}>
                <Plus className="w-4 h-4 mr-2" />
                Make a Link
              </Button>
            </CardContent>
          </Card>
        ) : (
          links.map((link) => (
            <Card key={link.id} variant="glass" className="hover:border-white/20 transition-all" data-testid="short-link">
              <CardContent className="flex flex-col sm:flex-row gap-6">
                <div className="shrink-0 self-center sm:self-start">
                  <Image
                    src={`/api/links/${link.id}/qr`}
                    alt={`QR code for ${link.label}`}
                    width={160}
                    height={160}
                    unoptimized
                    className="rounded-lg bg-white"
                  />
                  <a
                    href={`/api/links/${link.id}/qr?download=1`}
                    download={`meetwith-${link.code}.png`}
                    className="mt-2 max-lg:-mt-1 max-lg:py-3 max-lg:-mb-3 flex items-center justify-center gap-1.5 text-sm text-violet-500 dark:text-violet-400 hover:text-violet-400 dark:hover:text-violet-300"
                  >
                    <Download className="w-4 h-4" />
                    Download QR
                  </a>
                </div>

                <div className="flex-1 min-w-0 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-gray-900 dark:text-white">{link.label}</h3>
                    <span className={`text-xs px-2 py-0.5 rounded-full ${
                      link.is_active
                        ? 'bg-green-500/20 text-green-400 border border-green-500/30'
                        : 'bg-gray-500/20 text-gray-400 border border-gray-500/30'
                    }`}>
                      {link.is_active ? 'Active' : 'Turned off'}
                    </span>
                  </div>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    Opens {link.event_types ? link.event_types.name : 'the questions'}
                  </p>

                  <div className="flex items-center gap-2">
                    <code className="flex-1 min-w-0 truncate px-3 py-2 rounded-lg bg-gray-100 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-sm text-gray-900 dark:text-white">
                      {link.short_url}
                    </code>
                    <Button variant="secondary" size="sm" className="max-lg:min-h-11" onClick={() => copyLink(link)}>
                      <Copy className="w-4 h-4 mr-1.5" />
                      Copy
                    </Button>
                  </div>

                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-sm text-gray-600 dark:text-gray-400" data-testid="link-counts">
                    <li>Opened by {plural(link.stats.opens, 'person', 'people')} ({plural(link.stats.hits, 'hit', 'hits')})</li>
                    <li>Started the questions {link.stats.intakeStarts}</li>
                    <li>Bookings {link.stats.bookings}</li>
                    <li>Inquiries {link.stats.inquiries}</li>
                  </ul>

                  <div className="flex items-center gap-2 justify-end">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="max-lg:min-h-11 text-gray-500 dark:text-gray-400"
                      onClick={() => toggleActive(link)}
                    >
                      {link.is_active ? 'Deactivate' : 'Reactivate'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="max-lg:min-h-11 max-lg:min-w-11 text-red-400 hover:bg-red-500/10"
                      onClick={() => handleDelete(link)}
                      aria-label={`Delete ${link.label}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      {/* Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/30 dark:bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/10 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-white/10">
              <h2 className="text-xl font-semibold text-gray-900 dark:text-white">New Link</h2>
              <button
                onClick={() => setShowModal(false)}
                className="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-6">
              <Input
                label="Name"
                aria-label="Name"
                value={formData.label}
                onChange={(e) => setFormData(prev => ({ ...prev, label: e.target.value }))}
                placeholder="The card or campaign, such as Spring market table"
                maxLength={MAX_LABEL_LENGTH}
                required
              />

              <div>
                <label htmlFor="link-opens" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Opens
                </label>
                <select
                  id="link-opens"
                  value={formData.event_type_id}
                  onChange={(e) => setFormData(prev => ({ ...prev, event_type_id: e.target.value }))}
                  className={selectClass}
                >
                  <option value="">The questions</option>
                  {services.map((service) => (
                    <option key={service.id} value={service.id}>
                      {service.name}{service.is_active ? '' : ' (inactive)'}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex gap-3 pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  className="flex-1"
                  onClick={() => setShowModal(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" className="flex-1" disabled={saving}>
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    'Make Link'
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
