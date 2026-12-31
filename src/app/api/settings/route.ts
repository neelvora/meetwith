import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase/server'
import { loadBusinessName, MAX_BUSINESS_NAME_LENGTH } from '@/lib/branding'
import { isReservedUsername } from '@/lib/usernames'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Read on its own and never throws, so a database without the column yet
 * still loads the rest of the settings and reads as off.
 */
async function loadShowLiveStatus(db: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { data, error } = await db
      .from('users')
      .select('show_live_status')
      .eq('id', userId)
      .maybeSingle()
    if (error || !data) return false
    return (data as { show_live_status?: boolean | null }).show_live_status === true
  } catch {
    return false
  }
}

export async function GET() {
  const session = await getServerSession(authOptions)

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ 
      settings: {
        username: session.user.email?.split('@')[0],
        business_name: null,
        show_live_status: false,
        brand_color: 'violet',
        welcome_message: 'Welcome! Please select a time that works for you.',
        notifications: {
          email_confirmations: true,
          reminders: true,
          cancellations: true,
          marketing: false,
        }
      }
    })
  }

  // Get user settings
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('username, brand_color, welcome_message, notification_preferences')
    .eq('id', session.user.id)
    .single()

  const businessName = await loadBusinessName(supabaseAdmin, session.user.id)
  const showLiveStatus = await loadShowLiveStatus(supabaseAdmin, session.user.id)

  return NextResponse.json({
    settings: {
      username: user?.username || session.user.email?.split('@')[0],
      business_name: businessName,
      show_live_status: showLiveStatus,
      brand_color: user?.brand_color || 'violet',
      welcome_message: user?.welcome_message || 'Welcome! Please select a time that works for you.',
      notifications: user?.notification_preferences || {
        email_confirmations: true,
        reminders: true,
        cancellations: true,
        marketing: false,
      }
    }
  })
}

export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)

  if (!session?.user?.email || !session.user.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
  }

  const body = await request.json()
  const { section, profile, branding, notifications } = body

  try {
    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString()
    }

    if (section === 'profile' && profile) {
      if (profile.show_live_status !== undefined) {
        if (typeof profile.show_live_status !== 'boolean') {
          return NextResponse.json({ error: 'Live status must be on or off' }, { status: 400 })
        }
        updates.show_live_status = profile.show_live_status
      }

      if (profile.name) updates.name = profile.name
      
      if (profile.username) {
        // Validate username format
        const usernameRegex = /^[a-z0-9_-]{3,30}$/
        const normalizedUsername = profile.username.toLowerCase().trim()
        
        if (!usernameRegex.test(normalizedUsername)) {
          return NextResponse.json({ 
            error: 'Username must be 3-30 characters, lowercase letters, numbers, hyphens, or underscores only' 
          }, { status: 400 })
        }

        if (isReservedUsername(normalizedUsername)) {
          // Someone already holding a reserved name can still save their profile
          const { data: current } = await supabaseAdmin
            .from('users')
            .select('username')
            .eq('id', session.user.id)
            .single()

          if (current?.username !== normalizedUsername) {
            return NextResponse.json({ error: 'This username is reserved' }, { status: 400 })
          }
        }
        
        // Check if username is already taken by another user
        const { data: existingUser } = await supabaseAdmin
          .from('users')
          .select('id')
          .eq('username', normalizedUsername)
          .neq('id', session.user.id)
          .single()
        
        if (existingUser) {
          return NextResponse.json({ 
            error: 'This username is already taken' 
          }, { status: 409 })
        }
        
        updates.username = normalizedUsername
      }
    }

    if (section === 'branding' && branding) {
      if (branding.brand_color) updates.brand_color = branding.brand_color
      if (branding.welcome_message !== undefined) updates.welcome_message = branding.welcome_message
      if (branding.business_name !== undefined) {
        if (branding.business_name !== null && typeof branding.business_name !== 'string') {
          return NextResponse.json({ error: 'Business name must be text' }, { status: 400 })
        }
        const businessName = (branding.business_name ?? '').trim()
        if (businessName.length > MAX_BUSINESS_NAME_LENGTH) {
          return NextResponse.json({
            error: `Business name must be ${MAX_BUSINESS_NAME_LENGTH} characters or fewer`
          }, { status: 400 })
        }
        updates.business_name = businessName || null
      }
    }

    if (section === 'notifications' && notifications) {
      updates.notification_preferences = notifications
    }

    const { error } = await supabaseAdmin
      .from('users')
      .update(updates)
      .eq('id', session.user.id)

    if (error) {
      console.error('Error updating settings:', error)
      return NextResponse.json({ error: 'Failed to save settings' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error saving settings:', error)
    return NextResponse.json({ error: 'Failed to save settings' }, { status: 500 })
  }
}
