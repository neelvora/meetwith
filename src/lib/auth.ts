import { getServerSession } from 'next-auth'
import type { NextAuthOptions } from 'next-auth'
import type { JWT } from 'next-auth/jwt'
import GoogleProvider from 'next-auth/providers/google'
import CredentialsProvider from 'next-auth/providers/credentials'
import bcrypt from 'bcryptjs'
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/supabase/server'
import { createDefaultAvailabilityRules } from '@/lib/availability/defaults'
import { upsertGoogleCalendarAccount } from '@/lib/calendar/storeAccount'
import { checkRateLimit, getClientId, RATE_LIMITS } from '@/lib/rateLimit'
import { pickAvailableUsername } from '@/lib/usernames'

// A bcrypt hash of a random value nobody knows. Checked when an account has no
// password, so that answer takes as long as a wrong password does.
const NO_PASSWORD_HASH = '$2b$12$60co8YoB2Nv4A9UWzb.OKeTXEJZq.Ylk1Xl2axOrBWxnQHYEEttP6'

/** True when the grant covers the calendar itself, not just the profile. */
function grantsCalendarAccess(scope?: string): boolean {
  if (!scope) return false
  return scope.includes('calendar.readonly') || scope.includes('calendar.events')
}

/** How this session signed in. Older sessions only carry an access token when Google issued them. */
function signInProvider(token: JWT): string {
  if (typeof token.signInProvider === 'string') return token.signInProvider
  return token.accessToken ? 'google' : 'credentials'
}

/**
 * Webhooks, services and other calendars the unproven password holder may have
 * pointed at themselves. Switched off, never deleted, so the owner can turn
 * theirs back on.
 */
async function switchOffClaimedAccountSetup(db: SupabaseClient, userId: string, googleAccountId: string | undefined): Promise<void> {
  const { error: webhookError } = await db
    .from('webhooks')
    .update({ is_active: false })
    .eq('user_id', userId)
  if (webhookError) throw webhookError

  // These show visitors the number, address or link the holder typed in
  const { error: serviceError } = await db
    .from('event_types')
    .update({ is_active: false })
    .eq('user_id', userId)
    .in('location_type', ['phone', 'in_person', 'custom'])
  if (serviceError) throw serviceError

  const { data: calendars, error: readError } = await db
    .from('calendar_accounts')
    .select('id, provider, provider_account_id')
    .eq('user_id', userId)
  if (readError) throw readError

  // Only the Google account signing in now is proven to be the owner's. A
  // matching email is not proof: another provider can report any address.
  const otherIds = ((calendars ?? []) as Array<{ id: string; provider: string; provider_account_id: string }>)
    .filter((row) => !(googleAccountId && row.provider === 'google' && row.provider_account_id === googleAccountId))
    .map((row) => row.id)
  if (otherIds.length === 0) return

  const { error: calendarError } = await db
    .from('calendar_accounts')
    .update({ write_to_calendar: false, include_in_availability: false, updated_at: new Date().toISOString() })
    .in('id', otherIds)
  if (calendarError) throw calendarError
}

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
      authorization: {
        params: {
          scope: 'openid email profile https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events',
          access_type: 'offline',
          prompt: 'consent',
        },
      },
    }),
    CredentialsProvider({
      name: 'Email',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) {
          throw new Error('Email and password are required')
        }

        if (!supabaseAdmin) {
          throw new Error('Database not configured')
        }

        const email = credentials.email.toLowerCase().trim()
        const clientId = getClientId({ headers: new Headers(req?.headers ?? {}) })
        const byClient = checkRateLimit(`signin:${clientId}`, RATE_LIMITS.auth)
        const byEmail = checkRateLimit(`signin-email:${email}`, RATE_LIMITS.authEmail)
        if (!byClient.success || !byEmail.success) {
          throw new Error('Too many sign-in attempts. Try again in a few minutes.')
        }

        // Look up user by email
        const { data: user } = await supabaseAdmin
          .from('users')
          .select('id, email, name, image, password_hash')
          .eq('email', email)
          .single()

        // One answer whether the email is unknown, Google-only, or the password is wrong
        const isValid = await bcrypt.compare(credentials.password, user?.password_hash || NO_PASSWORD_HASH)
        if (!user?.password_hash || !isValid) {
          throw new Error('Invalid email or password')
        }

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image,
        }
      },
    }),
  ],
  callbacks: {
    async signIn({ account, profile }) {
      // Linking a Google sign-in to an existing account relies on Google having verified the address
      if (account?.provider === 'google') {
        return (profile as { email_verified?: boolean } | undefined)?.email_verified === true
      }
      return true
    },
    async jwt({ token, account, user }) {
      // For credentials login, user object contains our DB user
      if (user?.id && !account) {
        token.dbUserId = user.id
      }
      
      // For OAuth (Google), store tokens
      if (account) {
        token.accessToken = account.access_token
        token.refreshToken = account.refresh_token
        token.expiresAt = account.expires_at
        token.providerAccountId = account.providerAccountId
        token.signInProvider = account.provider
      }
      
      // A password session ends once its account no longer has a password
      if (!account && token.dbUserId && supabaseAdmin && signInProvider(token) === 'credentials') {
        const { data: row, error } = await supabaseAdmin
          .from('users')
          .select('password_hash')
          .eq('id', token.dbUserId as string)
          .maybeSingle()

        if (error) {
          console.error('Error checking password session:', error)
        } else if (!row?.password_hash) {
          throw new Error('This password no longer signs in to this account')
        }
      }

      // Look up or create user in database and store the DB UUID (for Google OAuth)
      if (token.email && supabaseAdmin && !token.dbUserId) {
        const { data: existingUser } = await supabaseAdmin
          .from('users')
          .select('id, password_hash, email_verified, auth_provider')
          .eq('email', token.email)
          .single()
        
        if (existingUser) {
          // Google just proved who owns this address. A password set on it
          // before anyone proved that may belong to someone else, so drop it.
          // A claim that stopped partway has no password left but is still unproven
          const unproven = !existingUser.email_verified &&
            (Boolean(existingUser.password_hash) || existingUser.auth_provider === 'email')
          if (signInProvider(token) === 'google' && unproven) {
            // The holder's password sessions end first, so nothing they send after this lands
            if (existingUser.password_hash) {
              const { error: endError } = await supabaseAdmin
                .from('users')
                .update({ password_hash: null })
                .eq('id', existingUser.id)
              if (endError) {
                console.error('Error clearing unverified password:', endError)
                throw new Error('Could not link this Google account')
              }
            }

            // Before the account is marked proven, so a failure is retried on the next Google sign-in
            try {
              await switchOffClaimedAccountSetup(supabaseAdmin, existingUser.id, token.providerAccountId)
            } catch (setupError) {
              console.error('Error switching off webhooks, services and calendars on a claimed account:', setupError)
              throw new Error('Could not link this Google account')
            }

            const { error: clearError } = await supabaseAdmin
              .from('users')
              .update({
                email_verified: true,
                auth_provider: 'google',
                // Payouts would keep going to the Stripe account the holder connected
                stripe_account_id: null,
                stripe_account_status: null,
                stripe_onboarding_completed: false,
              })
              .eq('id', existingUser.id)

            if (clearError) {
              console.error('Error marking the claimed account proven:', clearError)
              throw new Error('Could not link this Google account')
            }
          }
          token.dbUserId = existingUser.id
        } else {
          // Create user with auto-generated UUID (Google OAuth users)
          const db = supabaseAdmin
          const insertUser = async () =>
            db
              .from('users')
              .insert({
                email: token.email,
                name: token.name as string,
                image: token.picture as string,
                username: await pickAvailableUsername(db, token.email as string),
                auth_provider: 'google',
                email_verified: true,
              })
              .select('id')
              .single()

          let { data: newUser, error: insertError } = await insertUser()
          // Another sign-up can take the same username between the check and the insert
          if (insertError?.code === '23505') {
            ({ data: newUser, error: insertError } = await insertUser())
          }
          if (insertError) {
            console.error('Error creating Google user:', insertError)
          }
          
          if (newUser) {
            token.dbUserId = newUser.id
            // Create default availability rules for new users
            await createDefaultAvailabilityRules(supabaseAdmin, newUser.id)
            console.log(`Created default availability rules for new user ${newUser.id}`)
          }
        }
      }

      // A Google sign-in asks for the same calendar grant the dashboard's
      // connect flow does, so record it against calendar_accounts. Without
      // this a reconnect from the login screen looks like it worked and
      // changes nothing.
      if (
        account?.provider === 'google' &&
        account.access_token &&
        account.refresh_token &&
        grantsCalendarAccess(account.scope) &&
        token.dbUserId &&
        token.email
      ) {
        try {
          await upsertGoogleCalendarAccount({
            userId: token.dbUserId as string,
            providerAccountId: account.providerAccountId,
            accountEmail: token.email as string,
            accessToken: account.access_token,
            refreshToken: account.refresh_token,
            expiresAt: typeof account.expires_at === 'number' ? account.expires_at : null,
            scope: account.scope || null,
          })
        } catch (error) {
          // Sign-in must still work even when this write does not
          console.error('Error storing calendar account on sign-in:', error)
        }
      }

      return token
    },
    async session({ session, token }) {
      // Use the database UUID, not Google's user ID
      if (session.user) {
        session.user.id = token.dbUserId as string
      }
      
      return session
    },
  },
  session: {
    strategy: 'jwt',
  },
  pages: {
    signIn: '/auth/signin',
  },
}

export async function auth() {
  return getServerSession(authOptions)
}
