'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { Check, Loader2, Send, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { isOwner } from '@/lib/ownerAuth'

const CHORD_WINDOW_MS = 600

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
}

export function OwnerNotesWidget() {
  const { data: session } = useSession()
  const [isOpen, setIsOpen] = useState(false)
  const [note, setNote] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle')
  const lastG = useRef(0)

  // Render gate, not the lock. /api/owner-notes checks the session itself, so
  // un-hiding this component from devtools buys nothing.
  const owner = isOwner(session)

  useEffect(() => {
    if (!owner) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return

      if (e.key === 'g') {
        lastG.current = Date.now()
        return
      }

      if (e.key === 'n' && Date.now() - lastG.current <= CHORD_WINDOW_MS) {
        lastG.current = 0
        setIsOpen((open) => !open)
        return
      }

      lastG.current = 0
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [owner])

  const submit = useCallback(async () => {
    if (!note.trim()) return
    setStatus('loading')

    try {
      const response = await fetch('/api/owner-notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          note,
          route: window.location.pathname,
          context: {
            viewport: { w: window.innerWidth, h: window.innerHeight },
            userAgent: navigator.userAgent,
          },
        }),
      })

      if (!response.ok) throw new Error('Failed to save note')

      setNote('')
      setStatus('success')
      setTimeout(() => setStatus('idle'), 1500)
    } catch {
      setStatus('error')
    }
  }, [note])

  if (!owner) return null

  return (
    <>
      {isOpen && (
        <div className="fixed bottom-24 right-6 z-50 w-80 rounded-2xl border border-gray-200 dark:border-white/10 bg-white dark:bg-gray-900 shadow-2xl">
          <div className="flex items-center justify-between px-4 pt-3">
            <span className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
              Note to self
            </span>
            <button
              onClick={() => setIsOpen(false)}
              aria-label="Close notes"
              className="p-1 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 pt-2 space-y-3">
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setIsOpen(false)
              }}
              rows={4}
              autoFocus
              maxLength={4000}
              placeholder="What did you just notice?"
              className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-sm text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent resize-none"
            />

            {status === 'error' && (
              <p className="text-red-500 dark:text-red-400 text-xs">
                Could not save that note.
              </p>
            )}

            <Button
              onClick={submit}
              size="sm"
              className="w-full"
              disabled={status === 'loading' || !note.trim()}
            >
              {status === 'loading' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Saving
                </>
              ) : status === 'success' ? (
                <>
                  <Check className="w-4 h-4" />
                  Saved
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  Save note
                </>
              )}
            </Button>
          </div>
        </div>
      )}
    </>
  )
}
