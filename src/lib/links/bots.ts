/**
 * Words that show up in the user agent of crawlers, link previews and
 * scripts. A match is still redirected, but its open is left out of the counts.
 */
const BOT_MARKERS = [
  'bot',
  'crawler',
  'spider',
  'preview',
  'facebookexternalhit',
  'slackbot',
  'twitterbot',
  'linkedinbot',
  'whatsapp',
  'discordbot',
  'telegrambot',
  'curl',
  'wget',
  'python-requests',
  'headlesschrome',
  'lighthouse',
]

/** Every browser sends a user agent, so an empty one counts as a bot too. */
export function looksLikeBot(userAgent: string | null | undefined): boolean {
  const agent = (userAgent || '').trim().toLowerCase()
  if (!agent) return true
  return BOT_MARKERS.some((marker) => agent.includes(marker))
}
