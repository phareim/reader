/**
 * Top-level routes that collide with `pages/[tag].vue`.
 * A tag with one of these names must not link directly to `/<tag>`.
 */
export const RESERVED_ROUTES = new Set([
  'article',
  'discover',
  'feed',
  'found',
  'good-reads',
  'highlights',
  'login',
  'mcp-settings',
  'search',
  'shelf',
  'sources',
  'taste',
])

/**
 * Estimate reading time in whole minutes (220 wpm) from raw HTML or plain text.
 * Returns null when there is no readable body yet.
 */
export function readingMinutes(htmlOrText: string | null | undefined): number | null {
  if (!htmlOrText) return null
  const plain = htmlOrText
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!plain) return null
  const words = plain.split(' ').length
  return Math.max(1, Math.round(words / 220))
}
