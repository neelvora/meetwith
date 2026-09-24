import type { Session } from 'next-auth'

export const OWNER_EMAIL = process.env.PLATFORM_OWNER_EMAIL?.trim().toLowerCase() || 'neelbvora@gmail.com'

export function isOwner(session: Session | null): boolean {
  return session?.user?.email?.toLowerCase() === OWNER_EMAIL
}

export function isOwnerEmail(email: string | null | undefined): boolean {
  return email?.toLowerCase() === OWNER_EMAIL
}
