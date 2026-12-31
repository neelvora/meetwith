'use client'

import { useRef, useState } from 'react'
import Image from 'next/image'
import { MessageSquare, X, Send, Loader2, Check, Image as ImageIcon } from 'lucide-react'
import { Button } from '@/components/ui'
import { TurnstileWidget, type TurnstileHandle } from '@/components/TurnstileWidget'
import {
  MAX_SCREENSHOT_BYTES,
  SCREENSHOT_SIZE_ERROR,
  SCREENSHOT_TYPE_ERROR,
  SCREENSHOT_TYPES,
} from '@/lib/feedbackScreenshot'

export function FeedbackButton() {
  const [isOpen, setIsOpen] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const turnstileRef = useRef<TurnstileHandle | null>(null)
  const [screenshot, setScreenshot] = useState<{ type: string; dataUrl: string } | null>(null)
  const [imageError, setImageError] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const attachImage = (file: File) => {
    if (!SCREENSHOT_TYPES.includes(file.type)) {
      setImageError(SCREENSHOT_TYPE_ERROR)
      return
    }
    if (file.size > MAX_SCREENSHOT_BYTES) {
      setImageError(SCREENSHOT_SIZE_ERROR)
      return
    }

    const reader = new FileReader()
    reader.onload = () => {
      setScreenshot({ type: file.type, dataUrl: reader.result as string })
      setImageError('')
    }
    reader.onerror = () => setImageError('Could not read that image. Please try again.')
    reader.readAsDataURL(file)
  }

  // A textarea ignores pasted images on its own, so text pastes are left alone
  const handlePaste = (e: React.ClipboardEvent) => {
    const file = Array.from(e.clipboardData.items)
      .find((item) => item.kind === 'file' && item.type.startsWith('image/'))
      ?.getAsFile()
    if (file) attachImage(file)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!feedback.trim()) return

    setStatus('loading')
    setErrorMessage('')

    try {
      const response = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          feedback,
          email,
          screenshot: screenshot
            ? { type: screenshot.type, data: screenshot.dataUrl.split(',')[1] }
            : undefined,
          'cf-turnstile-response': turnstileToken,
        }),
      })

      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data.error || 'Failed to send feedback')
      }

      setStatus('success')
      setFeedback('')
      setEmail('')
      setScreenshot(null)
      setImageError('')
      
      // Close after success
      setTimeout(() => {
        setIsOpen(false)
        setStatus('idle')
      }, 2000)
    } catch (error) {
      setStatus('error')
      setErrorMessage(
        error instanceof Error ? error.message : 'Failed to send feedback. Please try again.'
      )
      // The token was spent by the rejected attempt; a retry needs a fresh one
      turnstileRef.current?.reset()
    }
  }

  return (
    <>
      {/* Floating Button */}
      <button
        onClick={() => setIsOpen(true)}
        className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 rounded-full bg-violet-600 hover:bg-violet-700 text-white shadow-lg shadow-violet-500/25 transition-all hover:scale-105"
      >
        <MessageSquare className="w-5 h-5" />
        <span className="font-medium">Feedback</span>
      </button>

      {/* Modal */}
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          {/* Backdrop */}
          <div 
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setIsOpen(false)}
          />
          
          {/* Modal Content */}
          <div className="relative w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/10 rounded-2xl shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between p-4 border-b border-gray-200 dark:border-white/10">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-violet-500/20 flex items-center justify-center">
                  <MessageSquare className="w-5 h-5 text-violet-500 dark:text-violet-400" />
                </div>
                <div>
                  <h3 className="font-semibold text-gray-900 dark:text-white">Send Feedback</h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Help us improve MeetWith</p>
                </div>
              </div>
              <button
                onClick={() => setIsOpen(false)}
                className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-white/10 text-gray-400 hover:text-gray-700 dark:hover:text-white transition-colors"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <form onSubmit={handleSubmit} onPaste={handlePaste} className="p-4 space-y-4">
              {status === 'success' ? (
                <div className="text-center py-8">
                  <div className="w-16 h-16 rounded-full bg-green-500/20 flex items-center justify-center mx-auto mb-4">
                    <Check className="w-8 h-8 text-green-400" />
                  </div>
                  <h4 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">Thanks for your feedback!</h4>
                  <p className="text-gray-600 dark:text-gray-400 text-sm">We&apos;ll review it and get back to you if needed.</p>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      What&apos;s on your mind?
                    </label>
                    <textarea
                      value={feedback}
                      onChange={(e) => setFeedback(e.target.value)}
                      placeholder="Found a bug? Have a feature request? Let us know..."
                      rows={4}
                      className="w-full px-4 py-3 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent resize-none"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      Your email <span className="text-gray-500">(optional)</span>
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="For follow-up questions"
                      className="w-full px-4 py-3 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:border-transparent"
                    />
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs text-gray-500">
                      Tip: paste a screenshot into this form, or attach one. One image, 3 MB max.
                    </p>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={SCREENSHOT_TYPES.join(',')}
                      className="hidden"
                      aria-label="Choose an image"
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        if (file) attachImage(file)
                        // Lets the same file be picked again after removing it
                        e.target.value = ''
                      }}
                    />

                    {screenshot ? (
                      <div className="flex items-center gap-3">
                        <Image
                          src={screenshot.dataUrl}
                          alt="Attached screenshot"
                          width={64}
                          height={64}
                          unoptimized
                          className="w-16 h-16 rounded-lg object-cover border border-gray-200 dark:border-white/10"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="max-lg:min-h-11 text-gray-500 dark:text-gray-400"
                          onClick={() => setScreenshot(null)}
                        >
                          <X className="w-4 h-4 mr-2" />
                          Remove image
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="max-lg:min-h-11"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <ImageIcon className="w-4 h-4 mr-2" />
                        Attach image
                      </Button>
                    )}

                    {imageError && (
                      <p role="alert" className="text-red-500 dark:text-red-400 text-sm">{imageError}</p>
                    )}
                  </div>

                  {status === 'error' && (
                    <p className="text-red-500 dark:text-red-400 text-sm">{errorMessage}</p>
                  )}

                  <TurnstileWidget onVerify={setTurnstileToken} handleRef={turnstileRef} />

                  <Button
                    type="submit"
                    className="w-full"
                    disabled={status === 'loading' || !feedback.trim()}
                  >
                    {status === 'loading' ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Sending...
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4 mr-2" />
                        Send Feedback
                      </>
                    )}
                  </Button>
                </>
              )}
            </form>
          </div>
        </div>
      )}
    </>
  )
}
