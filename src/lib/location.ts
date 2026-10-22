/**
 * Where a service takes place, in words a visitor reads. An event type with
 * no location set has always meant Google Meet.
 */
export function describeLocation(locationType?: string | null, locationValue?: string | null): string {
  const value = locationValue?.trim() || ''
  switch (locationType) {
    case 'zoom':
      return 'Zoom'
    case 'phone':
      return value ? `Phone call (${value})` : 'Phone call'
    case 'in_person':
      return value ? `In person (${value})` : 'In person'
    case 'custom':
      return value || 'Location shared after booking'
    default:
      return 'Google Meet'
  }
}

/**
 * The same words for the pages a visitor sees before booking, where the
 * owner's phone number stays private until the booking is made.
 */
export function describePublicLocation(locationType?: string | null, locationValue?: string | null): string {
  return describeLocation(locationType, locationType === 'phone' ? null : locationValue)
}

export function isGoogleMeet(locationType?: string | null): boolean {
  return !locationType || !['zoom', 'phone', 'in_person', 'custom'].includes(locationType)
}
