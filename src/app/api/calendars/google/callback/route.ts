import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { GOOGLE_STATE_COOKIE } from '@/lib/calendar/oauthState'
import { supabaseAdmin } from '@/lib/supabase/server'
import { upsertGoogleCalendarAccount } from '@/lib/calendar/storeAccount'

/**
 * OAuth callback for connecting additional Google accounts
 * Exchanges code for tokens and stores them in database
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const state = searchParams.get('state')
  const error = searchParams.get('error')

  // Handle OAuth errors
  if (error) {
    console.error('OAuth error:', error)
    return NextResponse.redirect(new URL('/dashboard/calendars?error=oauth_denied', request.url))
  }

  if (!code || !state) {
    return NextResponse.redirect(new URL('/dashboard/calendars?error=missing_params', request.url))
  }

  // The account is attached to whoever is signed in here, and only when this
  // browser started the flow
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL('/auth/signin?callbackUrl=/dashboard/calendars', request.url))
  }

  const storedState = request.cookies.get(GOOGLE_STATE_COOKIE)?.value
  if (!storedState || storedState !== state) {
    return NextResponse.redirect(new URL('/dashboard/calendars?error=invalid_state', request.url))
  }

  if (!supabaseAdmin) {
    return NextResponse.redirect(new URL('/dashboard/calendars?error=db_not_configured', request.url))
  }

  // Exchange code for tokens
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  const redirectUri = `${process.env.NEXTAUTH_URL}/api/calendars/google/callback`

  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId || '',
        client_secret: clientSecret || '',
        code,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
      }),
    })

    const tokens = await tokenResponse.json()

    if (!tokenResponse.ok || !tokens.access_token) {
      console.error('Token exchange failed:', tokens)
      return NextResponse.redirect(new URL('/dashboard/calendars?error=token_exchange', request.url))
    }

    // Check granted scopes - users can uncheck permissions in granular consent
    const grantedScopes = tokens.scope || ''
    const hasCalendarWriteScope = grantedScopes.includes('calendar.events')
    
    // If user didn't grant calendar write permission, redirect with warning
    if (!hasCalendarWriteScope) {
      console.warn('User did not grant calendar write permission. Scopes:', grantedScopes)
      return NextResponse.redirect(new URL('/dashboard/calendars?error=missing_write_permission', request.url))
    }

    // Get user info from Google (for the NEW account being connected)
    const userInfoResponse = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    })
    const userInfo = await userInfoResponse.json()

    if (!userInfo.email) {
      return NextResponse.redirect(new URL('/dashboard/calendars?error=no_email', request.url))
    }

    const stored = await upsertGoogleCalendarAccount({
      userId: session.user.id,
      providerAccountId: userInfo.id || userInfo.email,
      accountEmail: userInfo.email,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: tokens.expires_in
        ? Math.floor(Date.now() / 1000) + tokens.expires_in
        : null,
      scope: tokens.scope || null,
    })

    if (!stored) {
      return NextResponse.redirect(new URL('/dashboard/calendars?error=db_error', request.url))
    }

    // Success! Redirect back to calendars page with appropriate message
    const redirectUrl = stored.setAsDefault
      ? '/dashboard/calendars?connected=true&default=true'
      : '/dashboard/calendars?connected=true'
    const response = NextResponse.redirect(new URL(redirectUrl, request.url))
    response.cookies.delete(GOOGLE_STATE_COOKIE)
    return response
  } catch (err) {
    console.error('OAuth callback error:', err)
    return NextResponse.redirect(new URL('/dashboard/calendars?error=unknown', request.url))
  }
}
