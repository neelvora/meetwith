import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, act, cleanup, fireEvent, within } from '@testing-library/react'

const { mockUseSession } = vi.hoisted(() => ({ mockUseSession: vi.fn() }))

vi.mock('next-auth/react', () => ({ useSession: mockUseSession }))

import { OwnerNotesWidget } from '@/components/OwnerNotesWidget'
import { OWNER_EMAIL } from '@/lib/ownerAuth'

function signedInAs(email: string | null) {
  mockUseSession.mockReturnValue({
    data: email
      ? { user: { id: 'user-1', email }, expires: '2099-01-01T00:00:00.000Z' }
      : null,
    status: email ? 'authenticated' : 'unauthenticated',
  })
}

function press(key: string, target: EventTarget = document.body) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    )
  })
}

function chord(target?: EventTarget) {
  press('g', target)
  press('n', target)
}

// The panel is the only textarea this component renders, so its presence is
// the open/closed signal. Queries stay inside the render container because
// some tests park a decoy field on the body.
function panel(container: HTMLElement) {
  return container.querySelector('textarea')
}

// A field elsewhere on the page, as if focus were in a booking or settings form
function withDecoyField(
  tag: 'input' | 'textarea' | 'contentEditable',
  run: (el: HTMLElement) => void
) {
  const el = document.createElement(tag === 'contentEditable' ? 'div' : tag)
  if (tag === 'contentEditable') {
    // jsdom does not derive isContentEditable from the attribute
    el.contentEditable = 'true'
    Object.defineProperty(el, 'isContentEditable', { value: true })
  }
  document.body.appendChild(el)
  try {
    run(el)
  } finally {
    el.remove()
  }
}

describe('OwnerNotesWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('renders nothing when logged out, and the chord does nothing', () => {
    signedInAs(null)
    const { container } = render(<OwnerNotesWidget />)

    expect(container).toBeEmptyDOMElement()
    chord()
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing for another signed-in account', () => {
    signedInAs('someone@example.com')
    const { container } = render(<OwnerNotesWidget />)

    expect(container).toBeEmptyDOMElement()
    chord()
    expect(container).toBeEmptyDOMElement()
  })

  it('opens on g then n for the owner', () => {
    signedInAs(OWNER_EMAIL)
    const { container } = render(<OwnerNotesWidget />)

    expect(panel(container)).toBeNull()
    chord()
    expect(panel(container)).toBeInTheDocument()
  })

  it('closes on a second chord', () => {
    signedInAs(OWNER_EMAIL)
    const { container } = render(<OwnerNotesWidget />)

    chord()
    expect(panel(container)).toBeInTheDocument()

    // The panel autofocuses its textarea, so the toggle has to come from a
    // target that is not the field itself.
    chord(document.body)
    expect(panel(container)).toBeNull()
  })

  it('ignores n pressed more than 600ms after g', () => {
    signedInAs(OWNER_EMAIL)
    const { container } = render(<OwnerNotesWidget />)

    press('g')
    act(() => {
      vi.advanceTimersByTime(601)
    })
    press('n')

    expect(panel(container)).toBeNull()
  })

  it('opens when n follows g inside the window', () => {
    signedInAs(OWNER_EMAIL)
    const { container } = render(<OwnerNotesWidget />)

    press('g')
    act(() => {
      vi.advanceTimersByTime(599)
    })
    press('n')

    expect(panel(container)).toBeInTheDocument()
  })

  it('ignores the chord when a key falls between g and n', () => {
    signedInAs(OWNER_EMAIL)
    const { container } = render(<OwnerNotesWidget />)

    press('g')
    press('o')
    press('n')

    expect(panel(container)).toBeNull()
  })

  it('ignores the chord while typing in an input', () => {
    signedInAs(OWNER_EMAIL)
    const { container } = render(<OwnerNotesWidget />)

    withDecoyField('input', (el) => chord(el))

    expect(panel(container)).toBeNull()
  })

  it('ignores the chord while typing in a textarea', () => {
    signedInAs(OWNER_EMAIL)
    const { container } = render(<OwnerNotesWidget />)

    withDecoyField('textarea', (el) => chord(el))

    expect(panel(container)).toBeNull()
  })

  it('ignores the chord inside a contentEditable region', () => {
    signedInAs(OWNER_EMAIL)
    const { container } = render(<OwnerNotesWidget />)

    withDecoyField('contentEditable', (el) => chord(el))

    expect(panel(container)).toBeNull()
  })

  it('posts the note and clears the field', async () => {
    signedInAs(OWNER_EMAIL)
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<OwnerNotesWidget />)
    chord()

    const textarea = panel(container)!
    fireEvent.change(textarea, { target: { value: 'the empty state reads cold' } })

    await act(async () => {
      fireEvent.click(within(container).getByRole('button', { name: /save note/i }))
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/owner-notes')
    expect(init.method).toBe('POST')
    const body = JSON.parse(init.body)
    expect(body.note).toBe('the empty state reads cold')
    expect(body.route).toBe(window.location.pathname)
    expect(body.context.viewport).toEqual({
      w: window.innerWidth,
      h: window.innerHeight,
    })
    expect(textarea.value).toBe('')
  })

  it('keeps the note in the field when the post fails', async () => {
    signedInAs(OWNER_EMAIL)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))

    const { container } = render(<OwnerNotesWidget />)
    chord()

    const textarea = panel(container)!
    fireEvent.change(textarea, { target: { value: 'do not lose this' } })

    await act(async () => {
      fireEvent.click(within(container).getByRole('button', { name: /save note/i }))
    })

    expect(textarea.value).toBe('do not lose this')
    expect(within(container).getByText('Could not save that note.')).toBeInTheDocument()
  })

  it('does not post an empty note', async () => {
    signedInAs(OWNER_EMAIL)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const { container } = render(<OwnerNotesWidget />)
    chord()

    fireEvent.change(panel(container)!, { target: { value: '   ' } })
    await act(async () => {
      fireEvent.click(within(container).getByRole('button', { name: /save note/i }))
    })

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
