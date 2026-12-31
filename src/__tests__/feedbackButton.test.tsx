import { describe, it, expect, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('@/components/TurnstileWidget', () => ({
  TurnstileWidget: () => null,
}))

import { FeedbackButton } from '@/components/FeedbackButton'
import { MAX_SCREENSHOT_BYTES, SCREENSHOT_SIZE_ERROR } from '@/lib/feedbackScreenshot'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function openForm() {
  render(<FeedbackButton />)
  fireEvent.click(screen.getByRole('button', { name: 'Feedback' }))
  return screen.getByPlaceholderText(/Found a bug/)
}

function paste(target: Element, file: File) {
  fireEvent.paste(target, {
    clipboardData: { items: [{ kind: 'file', type: file.type, getAsFile: () => file }] },
  })
}

describe('feedback form screenshot', () => {
  it('attaches a pasted image and sends it', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)
    const textarea = openForm()

    paste(textarea, new File(['abc'], 'shot.png', { type: 'image/png' }))
    await screen.findByAltText('Attached screenshot')

    fireEvent.change(textarea, { target: { value: 'Broken layout' } })
    fireEvent.click(screen.getByRole('button', { name: /Send Feedback/ }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).screenshot).toEqual({
      type: 'image/png',
      data: btoa('abc'),
    })
  })

  it('removes the attached image', async () => {
    paste(openForm(), new File(['abc'], 'shot.png', { type: 'image/png' }))
    await screen.findByAltText('Attached screenshot')

    fireEvent.click(screen.getByRole('button', { name: /Remove image/ }))

    expect(screen.queryByAltText('Attached screenshot')).toBeNull()
  })

  it('shows an error for an image over 3 MB', () => {
    const big = new File([new Uint8Array(MAX_SCREENSHOT_BYTES + 1)], 'big.png', { type: 'image/png' })
    paste(openForm(), big)

    expect(screen.getByRole('alert').textContent).toBe(SCREENSHOT_SIZE_ERROR)
    expect(screen.queryByAltText('Attached screenshot')).toBeNull()
  })
})
