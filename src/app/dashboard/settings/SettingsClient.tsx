'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { User, Bell, Palette, Loader2, Check, AlertCircle, Link as LinkIcon, Calendar, ExternalLink } from 'lucide-react'
import { Button, Card, CardHeader, CardTitle, CardDescription, CardContent, Input } from '@/components/ui'

interface UserProfile {
  name: string
  username: string
  email: string
  image?: string
  brand_color: string
  business_name: string
  show_live_status: boolean
  welcome_message: string
  notifications: {
    email_confirmations: boolean
    reminders: boolean
    cancellations: boolean
    marketing: boolean
  }
}

const BRAND_COLORS = [
  { name: 'violet', value: '#8b5cf6' },
  { name: 'blue', value: '#3b82f6' },
  { name: 'emerald', value: '#10b981' },
  { name: 'orange', value: '#f97316' },
  { name: 'pink', value: '#ec4899' },
]

interface Props {
  initialProfile: {
    name: string
    email: string
    image?: string
  }
}

export default function SettingsClient({ initialProfile }: Props) {
  const [profile, setProfile] = useState<UserProfile>({
    name: initialProfile.name || '',
    username: initialProfile.email?.split('@')[0] || '',
    email: initialProfile.email || '',
    image: initialProfile.image,
    brand_color: 'violet',
    business_name: '',
    show_live_status: false,
    welcome_message: 'Welcome! Please select a time that works for you.',
    notifications: {
      email_confirmations: true,
      reminders: true,
      cancellations: true,
      marketing: false,
    },
  })
  
  const [saving, setSaving] = useState<string | null>(null)
  const [notification, setNotification] = useState<{ type: 'success' | 'error', message: string } | null>(null)
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle')
  const [originalUsername, setOriginalUsername] = useState<string>('')
  const [savedBusinessName, setSavedBusinessName] = useState('')
  const [savedShowLiveStatus, setSavedShowLiveStatus] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')

  // Debounced username availability check
  const checkUsernameAvailability = useCallback(async (username: string) => {
    if (!username || username === originalUsername) {
      setUsernameStatus('idle')
      return
    }

    // Validate format first
    const usernameRegex = /^[a-z0-9_-]{3,30}$/
    const normalized = username.toLowerCase().trim()
    
    if (!usernameRegex.test(normalized)) {
      setUsernameStatus('invalid')
      return
    }

    setUsernameStatus('checking')

    try {
      const res = await fetch(`/api/settings/check-username?username=${encodeURIComponent(normalized)}`)
      const data = await res.json()
      
      if (data.available) {
        setUsernameStatus('available')
      } else {
        setUsernameStatus('taken')
      }
    } catch {
      setUsernameStatus('idle')
    }
  }, [originalUsername])

  useEffect(() => {
    const timer = setTimeout(() => {
      if (profile.username && profile.username !== originalUsername) {
        checkUsernameAvailability(profile.username)
      }
    }, 500) // Debounce 500ms

    return () => clearTimeout(timer)
  }, [profile.username, originalUsername, checkUsernameAvailability])

  useEffect(() => {
    fetchSettings()
  }, [])

  async function fetchSettings() {
    try {
      const res = await fetch('/api/settings')
      if (res.ok) {
        const data = await res.json()
        if (data.settings) {
          const username = data.settings.username || profile.username
          setProfile(prev => ({
            ...prev,
            username,
            brand_color: data.settings.brand_color || prev.brand_color,
            business_name: data.settings.business_name || '',
            show_live_status: data.settings.show_live_status === true,
            welcome_message: data.settings.welcome_message || prev.welcome_message,
            notifications: data.settings.notifications || prev.notifications,
          }))
          setOriginalUsername(username)
          setSavedBusinessName(data.settings.business_name || '')
          setSavedShowLiveStatus(data.settings.show_live_status === true)
        }
      }
    } catch (error) {
      console.error('Error fetching settings:', error)
    }
  }

  async function saveSection(section: string) {
    setSaving(section)
    setNotification(null)
    const businessName = profile.business_name.trim()
    const businessNameChanged = businessName !== savedBusinessName
    const showLiveStatusChanged = profile.show_live_status !== savedShowLiveStatus

    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          section,
          profile: {
            name: profile.name,
            username: profile.username,
            ...(showLiveStatusChanged ? { show_live_status: profile.show_live_status } : {}),
          },
          branding: {
            brand_color: profile.brand_color,
            welcome_message: profile.welcome_message,
            // Only sent when changed, so the color and message save on their own
            ...(businessNameChanged ? { business_name: businessName } : {}),
          },
          notifications: profile.notifications,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to save')
      }

      // Update original username after successful save
      if (section === 'profile') {
        setOriginalUsername(profile.username)
        setUsernameStatus('idle')
        setSavedShowLiveStatus(profile.show_live_status)
      }

      if (section === 'branding' && businessNameChanged) {
        setSavedBusinessName(businessName)
        setProfile(prev => ({ ...prev, business_name: businessName }))
      }

      setNotification({ type: 'success', message: 'Settings saved successfully!' })
      setTimeout(() => setNotification(null), 3000)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to save settings'
      setNotification({ type: 'error', message })
    } finally {
      setSaving(null)
    }
  }

  function toggleNotification(key: keyof typeof profile.notifications) {
    setProfile(prev => ({
      ...prev,
      notifications: {
        ...prev.notifications,
        [key]: !prev.notifications[key],
      },
    }))
  }

  async function handleDeleteAccount() {
    if (deleteConfirmText !== 'DELETE') return

    setDeleting(true)
    try {
      const res = await fetch('/api/account', {
        method: 'DELETE',
      })

      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to delete account')
      }

      // Sign out and redirect to home
      window.location.href = '/api/auth/signout?callbackUrl=/'
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to delete account'
      setNotification({ type: 'error', message })
      setDeleting(false)
      setShowDeleteModal(false)
    }
  }

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-24 sm:pb-8">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-2">Settings</h1>
        <p className="text-gray-600 dark:text-gray-400">
          Manage your account preferences and profile settings.
        </p>
      </div>

      {/* Notification */}
      {notification && (
        <div className={`mb-6 p-4 rounded-lg ${
          notification.type === 'success' 
            ? 'bg-green-500/20 border border-green-500/30 text-green-400' 
            : 'bg-red-500/20 border border-red-500/30 text-red-400'
        }`}>
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4" />
            {notification.message}
          </div>
        </div>
      )}

      {/* Profile */}
      <Card variant="glass" className="mb-6">
        <CardHeader>
          <div className="flex items-center gap-3">
            <User className="w-5 h-5 text-violet-400" />
            <div>
              <CardTitle>Profile</CardTitle>
              <CardDescription>Your public profile information</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center gap-4">
            {profile.image ? (
              <img 
                src={profile.image} 
                alt={profile.name || 'Profile'} 
                className="w-20 h-20 rounded-full border-2 border-white/20"
              />
            ) : (
              <div className="w-20 h-20 rounded-full bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center text-2xl font-bold text-white">
                {profile.name?.[0] || 'U'}
              </div>
            )}
            <Button variant="secondary" size="sm" disabled>
              Change Photo
            </Button>
          </div>

          <Input 
            label="Name" 
            value={profile.name}
            onChange={(e) => setProfile(prev => ({ ...prev, name: e.target.value }))}
            placeholder="Your name"
          />

          {/* Username / Booking Link Section */}
          <div className="space-y-2">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
              Your Booking Link
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex items-center flex-1 rounded-xl border border-gray-300 dark:border-white/10 bg-gray-50 dark:bg-white/5 overflow-hidden">
                <span className="px-4 py-3 text-sm text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-white/5 border-r border-gray-300 dark:border-white/10 whitespace-nowrap">
                  meetwith.dev/
                </span>
                <input
                  type="text"
                  value={profile.username}
                  onChange={(e) => {
                    const value = e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '')
                    setProfile(prev => ({ ...prev, username: value }))
                  }}
                  placeholder="your-username"
                  className="flex-1 px-4 py-3 bg-transparent text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none text-sm min-w-0"
                />
              </div>
              {/* Status indicator */}
              <div className="flex items-center justify-center sm:w-auto">
                {usernameStatus === 'checking' && (
                  <div className="flex items-center gap-2 text-gray-500 text-sm px-3 py-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span className="hidden sm:inline">Checking...</span>
                  </div>
                )}
                {usernameStatus === 'available' && (
                  <div className="flex items-center gap-2 text-green-500 text-sm px-3 py-2">
                    <Check className="w-4 h-4" />
                    <span>Available</span>
                  </div>
                )}
                {usernameStatus === 'taken' && (
                  <div className="flex items-center gap-2 text-red-500 text-sm px-3 py-2">
                    <AlertCircle className="w-4 h-4" />
                    <span>Taken</span>
                  </div>
                )}
                {usernameStatus === 'invalid' && (
                  <div className="flex items-center gap-2 text-amber-500 text-sm px-3 py-2">
                    <AlertCircle className="w-4 h-4" />
                    <span>Invalid</span>
                  </div>
                )}
              </div>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              3-30 characters. Lowercase letters, numbers, hyphens, and underscores only.
            </p>
            {profile.username && profile.username !== originalUsername && usernameStatus === 'available' && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-violet-500/10 border border-violet-500/20">
                <LinkIcon className="w-4 h-4 text-violet-400" />
                <span className="text-sm text-violet-400 dark:text-violet-300">
                  Your new booking link: <span className="font-medium">meetwith.dev/{profile.username}</span>
                </span>
              </div>
            )}
          </div>

          <Input 
            label="Email" 
            value={profile.email}
            disabled
            className="opacity-60"
          />

          <div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 gap-3">
            <div className="flex-1">
              <p className="font-medium text-gray-900 dark:text-white">Show my live status</p>
              <p className="text-sm text-gray-500 dark:text-gray-500">
                Lets other sites check whether you are free right now. It only says free or busy, never what the meeting is.
              </p>
            </div>
            <button
              type="button"
              aria-label="Show my live status"
              aria-pressed={profile.show_live_status}
              onClick={() => setProfile(prev => ({ ...prev, show_live_status: !prev.show_live_status }))}
              className={`w-12 h-7 rounded-full transition-all relative max-lg:before:absolute max-lg:before:inset-x-0 max-lg:before:-inset-y-2 shrink-0 self-end sm:self-auto ${
                profile.show_live_status ? 'bg-violet-500' : 'bg-gray-300 dark:bg-gray-700'
              }`}
            >
              <span
                className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${
                  profile.show_live_status ? 'left-6' : 'left-1'
                }`}
              />
            </button>
          </div>

          <div className="flex justify-end">
            <Button 
              className="max-lg:min-h-11"
              onClick={() => saveSection('profile')} 
              disabled={
                saving === 'profile' || 
                usernameStatus === 'taken' || 
                usernameStatus === 'invalid' ||
                usernameStatus === 'checking'
              }
            >
              {saving === 'profile' ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                'Save Changes'
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Branding */}
      <Card variant="glass" className="mb-6">
        <CardHeader>
          <div className="flex items-center gap-3">
            <Palette className="w-5 h-5 text-violet-400" />
            <div>
              <CardTitle>Branding</CardTitle>
              <CardDescription>Customize your booking page appearance</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Brand Color
            </label>
            <div className="flex gap-3">
              {BRAND_COLORS.map((color) => (
                <button
                  key={color.name}
                  onClick={() => setProfile(prev => ({ ...prev, brand_color: color.name }))}
                  className={`w-10 h-10 max-lg:w-11 max-lg:h-11 rounded-lg ring-2 ring-offset-2 ring-offset-white dark:ring-offset-gray-900 transition-all ${
                    profile.brand_color === color.name ? 'ring-gray-900 dark:ring-white' : 'ring-transparent'
                  } hover:ring-gray-400 dark:hover:ring-white/50`}
                  style={{ backgroundColor: color.value }}
                />
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Input
              label="Business name"
              value={profile.business_name}
              onChange={(e) => setProfile(prev => ({ ...prev, business_name: e.target.value }))}
              placeholder="Your business name"
              maxLength={80}
            />
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Shown on your booking page and in emails instead of your own name. Leave it empty to use your name.
            </p>
          </div>

          <Input 
            label="Welcome Message" 
            value={profile.welcome_message}
            onChange={(e) => setProfile(prev => ({ ...prev, welcome_message: e.target.value }))}
            placeholder="Custom welcome message"
          />

          <div className="flex justify-end">
            <Button className="max-lg:min-h-11" onClick={() => saveSection('branding')} disabled={saving === 'branding'}>
              {saving === 'branding' ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                'Save Changes'
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Calendar Settings - Links to dedicated page */}
      <Card variant="glass" className="mb-6">
        <CardHeader>
          <div className="flex items-center gap-3">
            <Calendar className="w-5 h-5 text-violet-400" />
            <div>
              <CardTitle>Calendar Integration</CardTitle>
              <CardDescription>Manage your connected calendars and booking preferences</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 gap-4">
            <div className="flex-1">
              <p className="font-medium text-gray-900 dark:text-white">Connected Calendars</p>
              <p className="text-sm text-gray-500 dark:text-gray-500">
                Add, remove, or manage which calendars are checked for conflicts and where new bookings are created
              </p>
            </div>
            <Link href="/dashboard/calendars">
              <Button variant="secondary" className="w-full sm:w-auto max-lg:min-h-11">
                <span>Manage Calendars</span>
                <ExternalLink className="w-4 h-4 ml-2" />
              </Button>
            </Link>
          </div>
          
          <div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 gap-4">
            <div className="flex-1">
              <p className="font-medium text-gray-900 dark:text-white">Availability Rules</p>
              <p className="text-sm text-gray-500 dark:text-gray-500">
                Set your working hours and when you&apos;re available for meetings
              </p>
            </div>
            <Link href="/dashboard/availability">
              <Button variant="secondary" className="w-full sm:w-auto max-lg:min-h-11">
                <span>Set Availability</span>
                <ExternalLink className="w-4 h-4 ml-2" />
              </Button>
            </Link>
          </div>

          <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
            <span className="font-medium">Note:</span> When you connect a Google Calendar, we request permission to read your events (for conflict checking) and create events (for new bookings). 
            Your first connected calendar is automatically set as the default for new bookings.
          </p>
        </CardContent>
      </Card>

      {/* Notifications */}
      <Card variant="glass" className="mb-6">
        <CardHeader>
          <div className="flex items-center gap-3">
            <Bell className="w-5 h-5 text-violet-400" />
            <div>
              <CardTitle>Notifications</CardTitle>
              <CardDescription>Choose when to receive notifications</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {[
            { key: 'email_confirmations' as const, label: 'Email confirmations', description: 'Get notified when someone books with you' },
            { key: 'reminders' as const, label: 'Reminders', description: 'Receive reminder emails before meetings' },
            { key: 'cancellations' as const, label: 'Cancellations', description: 'Get notified when bookings are cancelled' },
            { key: 'marketing' as const, label: 'Marketing emails', description: 'Product updates and tips' },
          ].map((item) => (
            <div key={item.key} className="flex flex-col sm:flex-row sm:items-center justify-between p-4 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 gap-3">
              <div className="flex-1">
                <p className="font-medium text-gray-900 dark:text-white">{item.label}</p>
                <p className="text-sm text-gray-500 dark:text-gray-500">{item.description}</p>
              </div>
              <button 
                onClick={() => toggleNotification(item.key)}
                className={`w-12 h-7 rounded-full transition-all relative max-lg:before:absolute max-lg:before:inset-x-0 max-lg:before:-inset-y-2 shrink-0 self-end sm:self-auto ${
                  profile.notifications[item.key] ? 'bg-violet-500' : 'bg-gray-300 dark:bg-gray-700'
                }`}
              >
                <span 
                  className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${
                    profile.notifications[item.key] ? 'left-6' : 'left-1'
                  }`} 
                />
              </button>
            </div>
          ))}

          <div className="flex justify-end pt-4">
            <Button className="max-lg:min-h-11" onClick={() => saveSection('notifications')} disabled={saving === 'notifications'}>
              {saving === 'notifications' ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                'Save Changes'
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Danger Zone */}
      <Card variant="bordered" className="border-red-500/30">
        <CardHeader>
          <CardTitle className="text-red-400">Danger Zone</CardTitle>
          <CardDescription>Irreversible actions</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 rounded-xl bg-red-500/5 border border-red-500/20 gap-4">
            <div>
              <p className="font-medium text-gray-900 dark:text-white">Delete Account</p>
              <p className="text-sm text-gray-500 dark:text-gray-500">Permanently delete your account and all data</p>
            </div>
            <Button 
              variant="secondary" 
              className="max-lg:min-h-11 text-red-400 border-red-500/30 hover:bg-red-500/10 w-full sm:w-auto"
              onClick={() => setShowDeleteModal(true)}
            >
              Delete Account
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Delete Account Modal */}
      {showDeleteModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <Card variant="glass" className="max-w-md w-full border-red-500/30">
            <CardHeader>
              <CardTitle className="text-red-400">Delete Account</CardTitle>
              <CardDescription>This action cannot be undone</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-gray-300">
                This will permanently delete your account and all associated data including:
              </p>
              <ul className="list-disc list-inside text-sm text-gray-400 space-y-1">
                <li>All your bookings and booking history</li>
                <li>All your event types</li>
                <li>Your availability settings</li>
                <li>Connected calendar accounts</li>
                <li>Analytics data</li>
              </ul>
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">
                  Type <span className="font-mono text-red-400">DELETE</span> to confirm
                </label>
                <Input
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  className="font-mono"
                />
              </div>
              <div className="flex gap-3 pt-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setShowDeleteModal(false)
                    setDeleteConfirmText('')
                  }}
                  disabled={deleting}
                  className="flex-1"
                >
                  Cancel
                </Button>
                <Button
                  onClick={handleDeleteAccount}
                  disabled={deleteConfirmText !== 'DELETE' || deleting}
                  className="flex-1 bg-red-500 hover:bg-red-600 disabled:bg-red-500/50"
                >
                  {deleting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Deleting...
                    </>
                  ) : (
                    'Delete My Account'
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
