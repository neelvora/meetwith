import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import SettingsClient from '@/app/dashboard/settings/SettingsClient'

const fetchMock = vi.fn()

function settingsResponse(businessName: string | null) {
  return {
    ok: true,
    json: async () => ({
      settings: { username: 'svc', brand_color: 'violet', welcome_message: 'Hello there', business_name: businessName },
    }),
  }
}

function brandingPosts() {
  return fetchMock.mock.calls
    .filter(([url, init]) => url === '/api/settings' && init?.method === 'POST')
    .map(([, init]) => JSON.parse(init.body as string))
    .filter(body => body.section === 'branding')
}

async function renderWith(businessName: string | null) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/api/settings' && init?.method === 'POST') return { ok: true, json: async () => ({ success: true }) }
    if (url === '/api/settings') return settingsResponse(businessName)
    return { ok: true, json: async () => ({}) }
  })
  render(<SettingsClient initialProfile={{ name: 'Test Owner', email: 'owner@example.com' }} />)
  const field = screen.getByPlaceholderText('Your business name') as HTMLInputElement
  await waitFor(() => expect(field.value).toBe(businessName ?? ''))
  await waitFor(() => expect(screen.getByDisplayValue('Hello there')).toBeTruthy())
  return field
}

function saveBranding() {
  const button = screen.getAllByRole('button').find(b => b.textContent?.includes('Save') && b.closest('div')?.parentElement?.textContent?.includes('Business name'))
  fireEvent.click(button!)
}

describe('Business name in Branding settings', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sits above Welcome Message with its helper line', async () => {
    await renderWith(null)
    const text = document.body.textContent || ''
    expect(text.indexOf('Business name')).toBeGreaterThan(-1)
    expect(text.indexOf('Business name')).toBeLessThan(text.indexOf('Welcome Message'))
    expect(text).toContain('Shown on your booking page and in emails instead of your own name. Leave it empty to use your name.')
  })

  it('loads the saved name and sends a changed one, trimmed, with the Branding save', async () => {
    const field = await renderWith('Example Studio')
    fireEvent.change(field, { target: { value: '  Example Studio Two  ' } })
    saveBranding()
    await waitFor(() => expect(brandingPosts()).toHaveLength(1))
    expect(brandingPosts()[0]).toMatchObject({
      section: 'branding',
      branding: { brand_color: 'violet', welcome_message: 'Hello there', business_name: 'Example Studio Two' },
    })
    await waitFor(() => expect(field.value).toBe('Example Studio Two'))
  })

  it('leaves the name out of the Branding save when it did not change', async () => {
    await renderWith('Example Studio')
    saveBranding()
    await waitFor(() => expect(brandingPosts()).toHaveLength(1))
    expect(brandingPosts()[0].branding).not.toHaveProperty('business_name')
  })

  it('sends an empty name when the owner clears it', async () => {
    const field = await renderWith('Example Studio')
    fireEvent.change(field, { target: { value: '   ' } })
    saveBranding()
    await waitFor(() => expect(brandingPosts()).toHaveLength(1))
    expect(brandingPosts()[0].branding.business_name).toBe('')
  })
})
