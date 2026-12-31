import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import SettingsClient from '@/app/dashboard/settings/SettingsClient'

const fetchMock = vi.fn()

function profilePosts() {
  return fetchMock.mock.calls
    .filter(([url, init]) => url === '/api/settings' && init?.method === 'POST')
    .map(([, init]) => JSON.parse(init.body as string))
    .filter(body => body.section === 'profile')
}

async function renderWith(showLiveStatus: boolean | undefined) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/api/settings' && init?.method === 'POST') return { ok: true, json: async () => ({ success: true }) }
    if (url === '/api/settings') {
      return {
        ok: true,
        json: async () => ({
          settings: { username: 'svc', brand_color: 'violet', welcome_message: 'Hello there', business_name: null, show_live_status: showLiveStatus },
        }),
      }
    }
    return { ok: true, json: async () => ({}) }
  })
  render(<SettingsClient initialProfile={{ name: 'Test Owner', email: 'owner@example.com' }} />)
  await waitFor(() => expect(screen.getByDisplayValue('Hello there')).toBeTruthy())
  return screen.getByRole('button', { name: 'Show my live status' })
}

function profileSave(toggle: HTMLElement) {
  let el: HTMLElement | null = toggle
  while (el && !within(el).queryByRole('button', { name: 'Save Changes' })) el = el.parentElement
  return { card: el!, button: within(el!).getByRole('button', { name: 'Save Changes' }) }
}

describe('Show my live status switch', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sits in the Profile card with its help text and starts off', async () => {
    const toggle = await renderWith(false)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    const { card } = profileSave(toggle)
    expect(card.textContent).toContain('Your Booking Link')
    expect(card.textContent).toContain('Show my live status')
    expect(card.textContent).toContain(
      'Lets other sites check whether you are free right now. It only says free or busy, never what the meeting is.'
    )
  })

  it('starts off when the setting is missing', async () => {
    const toggle = await renderWith(undefined)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
  })

  it('shows on when the setting is saved on', async () => {
    const toggle = await renderWith(true)
    await waitFor(() => expect(toggle.getAttribute('aria-pressed')).toBe('true'))
  })

  it('sends the new value with the Profile save when it was turned on', async () => {
    const toggle = await renderWith(false)
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(profileSave(toggle).button)
    await waitFor(() => expect(profilePosts()).toHaveLength(1))
    expect(profilePosts()[0].profile.show_live_status).toBe(true)
  })

  it('leaves it out of the Profile save when it did not change', async () => {
    const toggle = await renderWith(true)
    await waitFor(() => expect(toggle.getAttribute('aria-pressed')).toBe('true'))
    fireEvent.click(profileSave(toggle).button)
    await waitFor(() => expect(profilePosts()).toHaveLength(1))
    expect(profilePosts()[0].profile).not.toHaveProperty('show_live_status')
  })
})
