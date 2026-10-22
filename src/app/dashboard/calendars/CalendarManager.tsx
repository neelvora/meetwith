'use client'

import { useState, useEffect, useRef } from 'react'
import { useSession, signIn } from 'next-auth/react'
import { useSearchParams } from 'next/navigation'
import { Calendar, Plus, Check, RefreshCw, Trash2, ChevronDown, ChevronUp, Eye, Edit2, AlertCircle, ShieldAlert, Key } from 'lucide-react'
import { Button, Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui'
import type { CalendarAccountSummary } from '@/types'
import type { GoogleCalendar } from '@/lib/calendar/googleClient'

function formatSince(timestamp: string): string {
  return new Date(timestamp).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

interface SavedCalendar {
  id: string
  calendar_id: string
  calendar_name: string
  include_in_availability: boolean
  write_to_calendar: boolean
}

export default function CalendarManager() {
  const { data: session, status } = useSession()
  const searchParams = useSearchParams()
  const accountsRef = useRef<HTMLDivElement>(null)
  const [accounts, setAccounts] = useState<CalendarAccountSummary[]>([])
  const [savedCalendars, setSavedCalendars] = useState<SavedCalendar[]>([])
  const [googleCalendars, setGoogleCalendars] = useState<GoogleCalendar[]>([])
  const [allCalendars, setAllCalendars] = useState<Array<GoogleCalendar & { accountEmail: string }>>([])
  const [loading, setLoading] = useState(true)
  const [expandedAccount, setExpandedAccount] = useState<string | null>(null)
  const [loadingCalendars, setLoadingCalendars] = useState(false)
  const [loadingAllCalendars, setLoadingAllCalendars] = useState(false)
  const [savingCalendar, setSavingCalendar] = useState<string | null>(null)
  const [connectingAccount, setConnectingAccount] = useState(false)
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [permissionError, setPermissionError] = useState<string | null>(null)

  // Check for connection result from URL params
  useEffect(() => {
    if (searchParams.get('connected') === 'true') {
      const isDefault = searchParams.get('default') === 'true'
      const message = isDefault 
        ? 'Google account connected! This calendar has been set as your default for new bookings.'
        : 'Google account connected successfully!'
      setNotification({ type: 'success', message })
      // Clear the URL param
      window.history.replaceState({}, '', '/dashboard/calendars')
    } else if (searchParams.get('success') === 'outlook_connected') {
      setNotification({ type: 'success', message: 'Outlook account connected successfully!' })
      window.history.replaceState({}, '', '/dashboard/calendars')
    } else if (searchParams.get('error')) {
      const errorMap: Record<string, string> = {
        oauth_denied: 'Connection was cancelled',
        access_denied: 'Connection was cancelled',
        missing_params: 'Invalid OAuth response',
        no_code: 'Invalid OAuth response',
        expired: 'Connection request expired, please try again',
        invalid_state: 'Invalid connection state',
        db_not_configured: 'Database not configured',
        database_error: 'Database not configured',
        token_exchange: 'Failed to exchange tokens',
        token_exchange_failed: 'Failed to exchange tokens',
        no_email: 'Could not get email from Google',
        user_info_failed: 'Could not get your account details from Microsoft',
        no_calendars: 'No calendars found on that Microsoft account',
        outlook_not_configured: 'Outlook is not set up on this deployment',
        callback_failed: 'Connection failed, please try again',
        db_error: 'Failed to save account',
        unknown: 'An unknown error occurred',
        missing_write_permission: 'You must check BOTH permission boxes on the Google consent screen to allow MeetWith to create calendar events for your bookings. Please try again and select all permissions.',
      }
      setNotification({ 
        type: 'error', 
        message: errorMap[searchParams.get('error') || ''] || 'Connection failed' 
      })
      window.history.replaceState({}, '', '/dashboard/calendars')
    }
  }, [searchParams])

  // Auto-dismiss notification - but keep permission errors longer
  useEffect(() => {
    if (notification) {
      // Keep permission-related errors visible longer (15s vs 5s)
      const timeout = notification.message.includes('permission') ? 15000 : 5000
      const timer = setTimeout(() => setNotification(null), timeout)
      return () => clearTimeout(timer)
    }
  }, [notification])

  // Scroll to accounts section if expand param is set
  useEffect(() => {
    if (searchParams.get('expand') === 'true' && accountsRef.current) {
      setTimeout(() => {
        accountsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 300)
    }
  }, [searchParams, loading])

  useEffect(() => {
    if (status === 'authenticated') {
      fetchAccounts()
    } else if (status === 'unauthenticated') {
      setLoading(false)
    }
  }, [status])

  async function fetchAccounts() {
    try {
      const res = await fetch('/api/calendars')
      const data = await res.json()
      const fetchedAccounts = data.accounts || []
      
      // Deduplicate accounts by email (keep the one with calendar_id if exists)
      const accountsByEmail = new Map<string, CalendarAccountSummary>()
      for (const account of fetchedAccounts) {
        const existing = accountsByEmail.get(account.account_email)
        if (!existing || (account.calendar_id && !existing.calendar_id)) {
          accountsByEmail.set(account.account_email, account)
        }
      }
      const deduplicatedAccounts = Array.from(accountsByEmail.values())
      
      setAccounts(deduplicatedAccounts)
      // Extract saved calendar preferences
      const saved = fetchedAccounts.map((a: CalendarAccountSummary) => ({
        id: a.id,
        calendar_id: a.calendar_id,
        calendar_name: a.calendar_name,
        include_in_availability: a.include_in_availability,
        write_to_calendar: a.write_to_calendar,
      }))
      setSavedCalendars(saved)
      
      // Auto-expand first account if coming from setup or has accounts
      const shouldAutoExpand = searchParams.get('setup') === 'calendar' || searchParams.get('expand') === 'true'
      if (deduplicatedAccounts.length > 0 && (shouldAutoExpand || !expandedAccount)) {
        const firstAccount = deduplicatedAccounts[0]
        setExpandedAccount(firstAccount.id)
        fetchGoogleCalendars(firstAccount.id)
      }
      
      // Fetch all calendars for the dropdown
      fetchAllCalendars(deduplicatedAccounts)
    } catch (error) {
      console.error('Error fetching accounts:', error)
    } finally {
      setLoading(false)
    }
  }
  
  async function fetchAllCalendars(accountsList: CalendarAccountSummary[]) {
    setLoadingAllCalendars(true)
    try {
      const allCals: Array<GoogleCalendar & { accountEmail: string }> = []
      for (const account of accountsList) {
        if (account.provider === 'google') {
          const res = await fetch(`/api/calendars/google/list?accountId=${account.id}`)
          const data = await res.json()
          if (data.calendars) {
            for (const cal of data.calendars) {
              allCals.push({ ...cal, accountEmail: account.account_email || '' })
            }
          }
        }
      }
      setAllCalendars(allCals)
    } catch (error) {
      console.error('Error fetching all calendars:', error)
    } finally {
      setLoadingAllCalendars(false)
    }
  }

  async function fetchGoogleCalendars(accountId: string) {
    if (loadingCalendars) return
    setLoadingCalendars(true)
    setPermissionError(null)
    try {
      const res = await fetch(`/api/calendars/google/list?accountId=${accountId}`)
      const data = await res.json()
      
      if (data.error) {
        // Check for permission-related errors
        if (data.error.includes('insufficient') || data.error.includes('scope') || data.error.includes('permission') || data.error.includes('403')) {
          setPermissionError('Calendar permissions may be missing. Please reconnect your account to grant full access.')
        } else {
          setPermissionError(data.error)
        }
        setGoogleCalendars([])
      } else {
        setGoogleCalendars(data.calendars || [])
        // If we got calendars, permissions are working
        setPermissionError(null)
      }
    } catch (error) {
      console.error('Error fetching Google calendars:', error)
      setPermissionError('Failed to fetch calendars. Please try reconnecting your account.')
    } finally {
      setLoadingCalendars(false)
    }
  }

  async function toggleCalendarAvailability(calendarId: string, calendarName: string, include: boolean) {
    setSavingCalendar(calendarId)
    try {
      // Check if calendar exists in saved list
      const existing = savedCalendars.find(c => c.calendar_id === calendarId)
      
      if (existing) {
        // Update existing
        await fetch('/api/calendars', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            calendarId,
            includeInAvailability: include,
          }),
        })
      } else {
        // Add new
        await fetch('/api/calendars', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            calendarId,
            calendarName,
            includeInAvailability: include,
          }),
        })
      }
      
      // Refresh the list
      await fetchAccounts()
    } catch (error) {
      console.error('Error updating calendar:', error)
    } finally {
      setSavingCalendar(null)
    }
  }

  async function setWriteCalendar(calendarId: string) {
    setSavingCalendar(calendarId)
    try {
      await fetch('/api/calendars', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          calendarId,
          writeToCalendar: true,
        }),
      })
      await fetchAccounts()
    } catch (error) {
      console.error('Error setting write calendar:', error)
    } finally {
      setSavingCalendar(null)
    }
  }

  function handleConnectGoogle() {
    signIn('google', { callbackUrl: '/dashboard/calendars' })
  }

  async function handleConnectAdditionalGoogle() {
    setConnectingAccount(true)
    try {
      const res = await fetch('/api/calendars/google/connect')
      const data = await res.json()
      
      if (data.authUrl) {
        window.location.href = data.authUrl
      } else {
        setNotification({ type: 'error', message: 'Failed to initiate connection' })
      }
    } catch (error) {
      console.error('Error connecting account:', error)
      setNotification({ type: 'error', message: 'Failed to connect account' })
    } finally {
      setConnectingAccount(false)
    }
  }

  function handleConnectOutlook() {
    // Unlike the Google endpoint, this one redirects straight into Microsoft's
    // consent screen instead of returning a URL, so go to it rather than fetch it.
    setConnectingAccount(true)
    window.location.href = '/api/calendars/outlook/connect'
  }

  async function handleReauthenticate(email?: string) {
    setConnectingAccount(true)
    try {
      // Use the connect endpoint with prompt=consent to force re-authorization
      const url = email 
        ? `/api/calendars/google/connect?reauth=true&hint=${encodeURIComponent(email)}`
        : '/api/calendars/google/connect?reauth=true'
      const res = await fetch(url)
      const data = await res.json()
      
      if (data.authUrl) {
        window.location.href = data.authUrl
      } else {
        setNotification({ type: 'error', message: 'Failed to initiate re-authentication' })
      }
    } catch (error) {
      console.error('Error re-authenticating:', error)
      setNotification({ type: 'error', message: 'Failed to re-authenticate' })
    } finally {
      setConnectingAccount(false)
    }
  }

  async function handleDisconnectAccount(accountId: string, accountEmail?: string) {
    if (!confirm(`Are you sure you want to disconnect ${accountEmail || 'this account'}? This will remove all calendars associated with this account.`)) {
      return
    }

    try {
      const res = await fetch(`/api/calendars/accounts/${accountId}`, {
        method: 'DELETE',
      })

      if (res.ok) {
        setNotification({ type: 'success', message: `${accountEmail || 'Account'} disconnected successfully` })
        await fetchAccounts()
        setExpandedAccount(null)
      } else {
        const data = await res.json()
        setNotification({ type: 'error', message: data.error || 'Failed to disconnect account' })
      }
    } catch (error) {
      console.error('Error disconnecting account:', error)
      setNotification({ type: 'error', message: 'Failed to disconnect account' })
    }
  }

  function toggleAccountExpand(accountId: string) {
    if (expandedAccount === accountId) {
      setExpandedAccount(null)
    } else {
      setExpandedAccount(accountId)
      fetchGoogleCalendars(accountId)
    }
  }

  function isCalendarSelected(calendarId: string): boolean {
    return savedCalendars.some(c => c.calendar_id === calendarId && c.include_in_availability)
  }

  function isWriteCalendar(calendarId: string): boolean {
    return savedCalendars.some(c => c.calendar_id === calendarId && c.write_to_calendar)
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <RefreshCw className="w-6 h-6 text-violet-400 animate-spin" />
      </div>
    )
  }

  const hasConnectedGoogle = accounts.some((a) => a.provider === 'google')
  const selectedCount = savedCalendars.filter(c => c.include_in_availability).length
  const writeCalendar = savedCalendars.find(c => c.write_to_calendar)
  const connectedGoogleAccounts = [...new Set(accounts.filter(a => a.provider === 'google').map(a => a.account_email))]

  return (
    <div className="space-y-8">
      {/* Notification */}
      {notification && (
        <div className={`flex items-center gap-3 p-4 rounded-lg border ${
          notification.type === 'success' 
            ? 'bg-green-500/10 border-green-500/30 text-green-400'
            : 'bg-red-500/10 border-red-500/30 text-red-400'
        }`}>
          {notification.type === 'success' ? (
            <Check className="w-5 h-5" />
          ) : (
            <AlertCircle className="w-5 h-5" />
          )}
          <p>{notification.message}</p>
          <button 
            onClick={() => setNotification(null)}
            className="ml-auto text-current opacity-70 hover:opacity-100"
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}
      {/* Status Summary with Default Calendar Dropdown */}
      {hasConnectedGoogle && (
        <Card variant="glass" className="border-violet-500/30">
          <CardContent className="py-4">
            <div className="flex flex-col gap-4">
              {/* Default Calendar Selection */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <label className="text-sm font-medium text-gray-900 dark:text-white whitespace-nowrap">
                  Default calendar for new bookings:
                </label>
                <div className="flex-1 max-w-md">
                  {loadingAllCalendars ? (
                    <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      Loading calendars...
                    </div>
                  ) : allCalendars.length > 0 ? (
                    <select
                      value={writeCalendar?.calendar_id || ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          setWriteCalendar(e.target.value)
                        }
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent"
                    >
                      <option value="" className="bg-white dark:bg-gray-900">Select a calendar...</option>
                      {allCalendars.map((cal) => (
                        <option key={cal.id} value={cal.id} className="bg-white dark:bg-gray-900">
                          {cal.summary} ({cal.accountEmail})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-sm text-amber-400">
                      No calendars available. Expand an account below to load calendars.
                    </p>
                  )}
                </div>
              </div>
              
              {/* Status info */}
              <div className="flex items-center gap-3 text-sm text-gray-500 dark:text-gray-400">
                <Eye className="w-4 h-4 text-violet-500 dark:text-violet-400" />
                <span>
                  Checking {selectedCount} calendar{selectedCount !== 1 ? 's' : ''} for conflicts
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Connected Calendars */}
      {accounts.length > 0 ? (
        <div id="calendar-accounts" ref={accountsRef} className="space-y-4 scroll-mt-24">
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Connected Accounts</h2>
          {accounts.map((account) => (
            <Card key={account.id} variant="glass">
              <CardContent className="p-0">
                {/* Account Header */}
                <div
                  className="flex flex-col sm:flex-row sm:items-center justify-between p-4 cursor-pointer hover:bg-gray-50 dark:hover:bg-white/5 transition-colors gap-3"
                  onClick={() => toggleAccountExpand(account.id)}
                >
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-gradient-to-br from-blue-500 to-cyan-500 flex items-center justify-center shrink-0">
                      <Calendar className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-semibold text-gray-900 dark:text-white flex flex-wrap items-center gap-2">
                        <span className="truncate">{account.provider === 'google' ? 'Google Calendar' : account.provider}</span>
                        {account.is_primary && (
                          <span className="text-xs px-2 py-0.5 rounded-full bg-green-500/20 text-green-500 dark:text-green-400 border border-green-500/30 shrink-0">
                            Primary
                          </span>
                        )}
                      </h3>
                      <p className="text-sm text-gray-500 dark:text-gray-400 truncate">{account.account_email}</p>
                      {account.disconnected_at && (
                        <p className="text-sm text-amber-600 dark:text-amber-400 mt-1" title={account.last_error || undefined}>
                          Disconnected since {formatSince(account.disconnected_at)}.{' '}
                          <button
                            onClick={(e) => {
                              e.stopPropagation()
                              handleReauthenticate(account.account_email)
                            }}
                            className="underline hover:no-underline"
                          >
                            Reconnect
                          </button>
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 self-end sm:self-auto">
                    {account.disconnected_at ? (
                      <div className="flex items-center gap-1.5 text-sm text-amber-600 dark:text-amber-400">
                        <AlertCircle className="w-4 h-4" />
                        <span className="hidden sm:inline">Disconnected</span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-sm text-green-500 dark:text-green-400">
                        <Check className="w-4 h-4" />
                        <span className="hidden sm:inline">Connected</span>
                      </div>
                    )}
                    {expandedAccount === account.id ? (
                      <ChevronUp className="w-5 h-5 text-gray-400" />
                    ) : (
                      <ChevronDown className="w-5 h-5 text-gray-400" />
                    )}
                  </div>
                </div>

                {/* Expanded Calendar List */}
                {expandedAccount === account.id && (
                  <div className="border-t border-gray-200 dark:border-white/10 p-4">
                    <div className="flex flex-col gap-1 mb-4">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-medium text-gray-900 dark:text-white">
                          Your calendars
                        </h4>
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            fetchGoogleCalendars(account.id)
                          }}
                          className="text-xs text-violet-400 hover:text-violet-300 flex items-center gap-1"
                        >
                          <RefreshCw className={`w-3 h-3 ${loadingCalendars ? 'animate-spin' : ''}`} />
                          Refresh
                        </button>
                      </div>
                      <p className="text-xs text-gray-500">
                        Choose a <span className="text-green-400">default</span> calendar for new bookings, and enable <span className="text-violet-400">conflict checking</span> on calendars you want us to check for busy times.
                      </p>
                    </div>
                    {loadingCalendars ? (
                      <div className="flex items-center justify-center py-8">
                        <RefreshCw className="w-5 h-5 text-violet-400 animate-spin" />
                      </div>
                    ) : googleCalendars.length > 0 ? (
                      <div className="space-y-2">
                        {/* Instruction text when no write calendar selected */}
                        {!writeCalendar && (
                          <div className="flex items-center gap-2 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 mb-3">
                            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                            <p className="text-sm text-amber-300">
                              Click <span className="font-semibold">&quot;Set default&quot;</span> next to a calendar to choose where new bookings appear
                            </p>
                          </div>
                        )}
                        {googleCalendars.map((cal) => {
                          const selected = isCalendarSelected(cal.id)
                          const isWrite = isWriteCalendar(cal.id)
                          const isSaving = savingCalendar === cal.id
                          const needsAttention = !writeCalendar && cal.primary
                          
                          return (
                            <div
                              key={cal.id}
                              className={`flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-lg border transition-all gap-3 ${
                                needsAttention
                                  ? 'bg-amber-500/5 border-amber-500/40 ring-1 ring-amber-500/30'
                                  : selected 
                                    ? 'bg-violet-500/10 border-violet-500/30' 
                                    : 'bg-gray-50 dark:bg-white/5 border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20'
                              }`}
                            >
                              <div className="flex items-center gap-3">
                                <div
                                  className="w-3 h-3 rounded-full shrink-0"
                                  style={{ backgroundColor: cal.backgroundColor || '#7c3aed' }}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{cal.summary}</p>
                                    {isWrite && (
                                      <span className="text-xs px-2 py-0.5 rounded-full bg-green-500/20 text-green-500 dark:text-green-400 border border-green-500/30 whitespace-nowrap">
                                        ✓ Default
                                      </span>
                                    )}
                                  </div>
                                  {cal.primary && (
                                    <p className="text-xs text-gray-500">Primary Google calendar</p>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-3 justify-end">
                                {/* Write Calendar Button - only show if not already default */}
                                {!isWrite && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setWriteCalendar(cal.id)
                                    }}
                                    disabled={isSaving}
                                    className={`flex items-center gap-1 px-2 py-1 rounded text-xs transition-all whitespace-nowrap ${
                                      needsAttention
                                        ? 'bg-amber-500 text-white hover:bg-amber-600 font-medium animate-pulse'
                                        : 'text-gray-500 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/10'
                                    }`}
                                    title="Set as default calendar for new bookings"
                                  >
                                    <Edit2 className="w-3 h-3" />
                                    Set as default
                                  </button>
                                )}
                                
                                {/* Include in Availability Toggle */}
                                <label className="flex items-center gap-2 cursor-pointer" title="When enabled, we'll check this calendar for conflicts when showing available slots">
                                  <span className="text-xs text-gray-500 dark:text-gray-400 hidden sm:inline">Check conflicts</span>
                                  <div className="relative inline-flex items-center">
                                    <input
                                      type="checkbox"
                                      checked={selected}
                                      disabled={isSaving}
                                      onChange={(e) => {
                                        e.stopPropagation()
                                        toggleCalendarAvailability(cal.id, cal.summary, e.target.checked)
                                      }}
                                      className="sr-only peer"
                                    />
                                    <div className={`w-9 h-5 rounded-full transition-colors peer-focus:ring-2 peer-focus:ring-violet-500/50 ${
                                      selected ? 'bg-violet-600' : 'bg-gray-300 dark:bg-gray-600'
                                    }`}>
                                      <div className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${
                                        selected ? 'translate-x-4' : 'translate-x-0'
                                      }`} />
                                    </div>
                                  </div>
                                </label>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ) : permissionError ? (
                      <div className="flex flex-col items-center gap-4 py-6">
                        <div className="flex items-center gap-2 text-amber-400">
                          <ShieldAlert className="w-5 h-5" />
                          <p className="text-sm font-medium">Permission Issue</p>
                        </div>
                        <p className="text-sm text-gray-400 text-center max-w-md">
                          {permissionError}
                        </p>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleReauthenticate(account.account_email)}
                          className="flex items-center gap-2"
                        >
                          <Key className="w-4 h-4" />
                          Reconnect & Grant Permissions
                        </Button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-4 py-6">
                        <p className="text-sm text-gray-500 text-center">
                          No calendars found. This might be a permissions issue.
                        </p>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleReauthenticate(account.account_email)}
                          className="flex items-center gap-2"
                        >
                          <Key className="w-4 h-4" />
                          Reconnect Account
                        </Button>
                      </div>
                    )}

                    {/* Account Actions */}
                    <div className="mt-6 pt-4 border-t border-gray-200 dark:border-white/10 flex flex-col sm:flex-row gap-3">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleReauthenticate(account.account_email)}
                        className="flex items-center gap-2"
                      >
                        <Key className="w-4 h-4" />
                        Refresh Permissions
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleDisconnectAccount(account.id, account.account_email)}
                        className="flex items-center gap-2 text-red-500 hover:text-red-400 hover:bg-red-500/10"
                      >
                        <Trash2 className="w-4 h-4" />
                        Disconnect Account
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card variant="glass">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <div className="w-16 h-16 rounded-full bg-gray-100 dark:bg-white/5 flex items-center justify-center mb-4">
              <Calendar className="w-8 h-8 text-gray-400 dark:text-gray-500" />
            </div>
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">No calendars connected</h3>
            <p className="text-gray-600 dark:text-gray-400 text-sm max-w-sm mb-4">
              Connect your Google Calendar to automatically check availability and create events.
            </p>
            <Button onClick={handleConnectGoogle}>
              <Plus className="w-4 h-4 mr-2" />
              Connect Google Calendar
            </Button>
            <p className="text-xs text-gray-500 dark:text-gray-500 mt-4 max-w-xs">
              <span className="font-medium">Important:</span> On the Google consent screen, check <span className="font-medium">both permission boxes</span> to allow calendar read and write access.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Add More Calendars */}
      <Card variant="glass">
        <CardHeader>
          <CardTitle>Add More Calendars</CardTitle>
          <CardDescription>Connect additional calendars to manage all your schedules</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid sm:grid-cols-2 gap-4">
            {/* Google - First Account */}
            {!hasConnectedGoogle && (
              <button
                onClick={handleConnectGoogle}
                className="flex items-center gap-3 p-4 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20 transition-all text-left group"
              >
                <div className="w-10 h-10 rounded-lg bg-white flex items-center justify-center">
                  <svg className="w-5 h-5" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                </div>
                <div className="flex-1">
                  <p className="font-medium text-gray-900 dark:text-white">Google Calendar</p>
                  <p className="text-xs text-gray-500">Gmail, Google Workspace</p>
                </div>
                <Plus className="w-5 h-5 text-gray-400 dark:text-gray-500 group-hover:text-gray-900 dark:group-hover:text-white transition-colors" />
              </button>
            )}

            {/* Add Another Google Account */}
            {hasConnectedGoogle && (
              <button
                onClick={handleConnectAdditionalGoogle}
                disabled={connectingAccount}
                className="flex items-center gap-3 p-4 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 hover:border-violet-500/50 transition-all text-left group"
              >
                <div className="w-10 h-10 rounded-lg bg-white flex items-center justify-center">
                  <svg className="w-5 h-5" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                </div>
                <div className="flex-1">
                  <p className="font-medium text-gray-900 dark:text-white">Add Another Google Account</p>
                  <p className="text-xs text-gray-500">
                    {connectedGoogleAccounts.length} account{connectedGoogleAccounts.length !== 1 ? 's' : ''} connected
                  </p>
                </div>
                {connectingAccount ? (
                  <RefreshCw className="w-5 h-5 text-violet-400 animate-spin" />
                ) : (
                  <Plus className="w-5 h-5 text-gray-400 dark:text-gray-500 group-hover:text-violet-500 dark:group-hover:text-violet-400 transition-colors" />
                )}
              </button>
            )}

            {/* Apple */}
            <button
              disabled
              className="flex items-center gap-3 p-4 rounded-xl bg-white/5 border border-white/10 text-left opacity-50 cursor-not-allowed"
            >
              <div className="w-10 h-10 rounded-lg bg-white flex items-center justify-center">
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="#000">
                  <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z" />
                </svg>
              </div>
              <div className="flex-1">
                <p className="font-medium text-white">Apple Calendar</p>
                <p className="text-xs text-gray-500">iCloud (Coming Soon)</p>
              </div>
            </button>

            {/* Outlook */}
            <button
              onClick={handleConnectOutlook}
              disabled={connectingAccount}
              className="flex items-center gap-3 p-4 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 hover:border-violet-500/50 transition-all text-left group"
            >
              <div className="w-10 h-10 rounded-lg bg-[#0078d4] flex items-center justify-center">
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="#fff">
                  <path d="M7.88 12.04q0 .45-.11.87-.1.41-.33.74-.22.33-.58.52-.37.2-.87.2t-.85-.2q-.35-.21-.57-.55-.22-.33-.33-.75-.1-.42-.1-.86t.1-.87q.1-.43.34-.76.22-.34.59-.54.36-.2.87-.2t.86.2q.35.21.57.55.22.34.31.77.1.43.1.88zM24 12v9.38q0 .46-.33.8-.33.32-.8.32H7.13q-.46 0-.8-.33-.32-.33-.32-.8V18H1q-.41 0-.7-.3-.3-.29-.3-.7V7q0-.41.3-.7Q.58 6 1 6h6.5V2.55q0-.44.3-.75.3-.3.75-.3h12.9q.44 0 .75.3.3.3.3.75V5.8l.02.04v6.16zm-8.5-2.7V2.55L8.2 2.5l-.3.05v3.45h8.7q.44 0 .75.3.3.3.3.75V9.2l5.85-3.5v-.15L15.5 9.34zM13 12.04q0-.45.11-.87.1-.42.33-.75.22-.34.58-.54.37-.19.87-.19.47 0 .85.18.37.19.58.53.22.33.33.75.1.43.1.9 0 .43-.1.85-.1.43-.33.76-.22.33-.59.54-.36.2-.87.2t-.85-.2q-.35-.21-.57-.54-.22-.34-.31-.77-.1-.43-.1-.85z" />
                </svg>
              </div>
              <div className="flex-1">
                <p className="font-medium text-gray-900 dark:text-white">Outlook Calendar</p>
                <p className="text-xs text-gray-500">Microsoft 365, Outlook.com</p>
              </div>
              {connectingAccount ? (
                <RefreshCw className="w-5 h-5 text-violet-400 animate-spin" />
              ) : (
                <Plus className="w-5 h-5 text-gray-400 dark:text-gray-500 group-hover:text-violet-500 dark:group-hover:text-violet-400 transition-colors" />
              )}
            </button>

            {/* CalDAV */}
            <button
              disabled
              className="flex items-center gap-3 p-4 rounded-xl bg-white/5 border border-white/10 text-left opacity-50 cursor-not-allowed"
            >
              <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center">
                <Calendar className="w-5 h-5 text-white" />
              </div>
              <div className="flex-1">
                <p className="font-medium text-white">CalDAV</p>
                <p className="text-xs text-gray-500">Self-hosted (Coming Soon)</p>
              </div>
            </button>
          </div>
        </CardContent>
      </Card>

      {/* Calendar Settings Info */}
      <Card variant="glass">
        <CardHeader>
          <CardTitle>How it works</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-4 text-sm text-gray-600 dark:text-gray-400">
            <div className="flex gap-3">
              <div className="w-6 h-6 rounded-full bg-violet-500/20 flex items-center justify-center shrink-0 mt-0.5">
                <span className="text-xs text-violet-400 font-bold">1</span>
              </div>
              <p>
                <strong className="text-gray-900 dark:text-white">Check availability:</strong> We scan your connected
                calendars to find times when you&apos;re free. Only busy/free information is used, and we
                never read event details.
              </p>
            </div>
            <div className="flex gap-3">
              <div className="w-6 h-6 rounded-full bg-violet-500/20 flex items-center justify-center shrink-0 mt-0.5">
                <span className="text-xs text-violet-400 font-bold">2</span>
              </div>
              <p>
                <strong className="text-gray-900 dark:text-white">Create events:</strong> When someone books a meeting,
                we create a calendar event with all the details and send invites.
              </p>
            </div>
            <div className="flex gap-3">
              <div className="w-6 h-6 rounded-full bg-violet-500/20 flex items-center justify-center shrink-0 mt-0.5">
                <span className="text-xs text-violet-400 font-bold">3</span>
              </div>
              <p>
                <strong className="text-gray-900 dark:text-white">Stay in sync:</strong> Cancellations and
                reschedulings automatically update your calendar.
              </p>
            </div>
          </div>
          
          {/* Permission tip */}
          <div className="mt-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/20">
            <p className="text-sm text-amber-600 dark:text-amber-400">
              <strong>Tip:</strong> When connecting your Google account, make sure to check <strong>both permission boxes</strong> on the consent screen:
            </p>
            <ul className="mt-2 text-sm text-amber-600/80 dark:text-amber-400/80 list-disc list-inside space-y-1">
              <li>&quot;View and edit events on all your calendars&quot; (required to create bookings)</li>
              <li>&quot;See and download any calendar&quot; (required to check for conflicts)</li>
            </ul>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
