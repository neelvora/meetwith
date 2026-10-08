import { describe, it, expect } from 'vitest'
import { suggestService, type ChosenOption } from '@/lib/intake/suggest'

const build = { id: 'svc-build', name: 'Site build' }
const intro = { id: 'svc-intro', name: 'Intro call' }
const audit = { id: 'svc-audit', name: 'Audit', isActive: false }
const services = [build, intro, audit]

function option(label: string, eventTypeId: string | null, reason: string | null = null): ChosenOption {
  return { label, eventTypeId, reason }
}

describe('suggestService', () => {
  it('returns the mapped service with that option\'s reason', () => {
    const result = suggestService([option('I need a new site', build.id, 'A build covers design and launch.')], services)
    expect(result?.eventType).toBe(build)
    expect(result?.reason).toBe('A build covers design and launch.')

    const other = suggestService([option('Just exploring', intro.id, 'A short call is the easiest start.')], services)
    expect(other?.eventType).toBe(intro)
    expect(other?.reason).toBe('A short call is the easiest start.')
  })

  it('quotes the visitor back when the reason is blank', () => {
    const result = suggestService([option('Just exploring', intro.id, '  ')], services)
    expect(result?.reason).toBe('You said "Just exploring".')

    const missing = suggestService([option('Just exploring', intro.id, null)], services)
    expect(missing?.reason).toBe('You said "Just exploring".')
  })

  it('breaks a tie in favor of the earliest question', () => {
    const result = suggestService(
      [option('First', intro.id, 'From the first question.'), option('Second', build.id, 'From the second.')],
      services
    )
    expect(result?.eventType).toBe(intro)
    expect(result?.reason).toBe('From the first question.')
  })

  it('lets a service with two votes win over one with one', () => {
    const result = suggestService(
      [
        option('First', intro.id, 'Intro reason.'),
        option('Second', build.id, 'Build reason one.'),
        option('Third', build.id, 'Build reason two.'),
      ],
      services
    )
    expect(result?.eventType).toBe(build)
    expect(result?.reason).toBe('Build reason one.')
  })

  it('ignores options that point at an inactive or unknown service', () => {
    const result = suggestService(
      [option('Audit me', audit.id, 'Audit reason.'), option('Gone', 'svc-deleted', 'Gone reason.'), option('Talk', intro.id)],
      services
    )
    expect(result?.eventType).toBe(intro)
    expect(result?.reason).toBe('You said "Talk".')
  })

  it('returns null when no option maps to a service', () => {
    expect(suggestService([option('Not sure', null), option('Audit me', audit.id)], services)).toBeNull()
    expect(suggestService([], services)).toBeNull()
  })
})
