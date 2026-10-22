import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

vi.mock('@/components/TurnstileWidget', () => ({ TurnstileWidget: () => null }))

import TimeSlotPicker from '@/app/[username]/TimeSlotPicker'
import BookingForm from '@/app/[username]/BookingForm'
import InquiryForm from '@/app/[username]/InquiryForm'

const eventType = { id: 'evt-1', slug: 'intro', name: 'Intro call', duration: 30 }
const slot = { date: '2030-01-07', start: '2030-01-07T15:00:00.000Z', end: '2030-01-07T15:30:00.000Z' }

describe('icon-only buttons in the booking flow have names', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({ json: async () => ({ slots: {} }) }) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('names the back and week buttons on the time picker', async () => {
    const onBack = vi.fn()
    render(<TimeSlotPicker username="host" eventType={eventType} onBack={onBack} onBook={() => {}} />)
    expect(await screen.findByRole('button', { name: 'Next week' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous week' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalled()
  })

  it('names the back button on the details form', () => {
    const onBack = vi.fn()
    render(<BookingForm username="host" eventType={eventType} selectedSlot={slot} hostName="Host" onBack={onBack} onSuccess={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalled()
  })

  it('names the back button on the inquiry form', () => {
    const onBack = vi.fn()
    render(<InquiryForm username="host" hostName="Host" onBack={onBack} onSuccess={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalled()
  })
})
