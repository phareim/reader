import { defineEventHandler, getHeader, getRequestURL, createError } from 'h3'

/**
 * Same-origin CSRF guard for all mutating `/api/*` requests.
 *
 * Because `session_token` is scoped to `.phareim.no` with `SameSite=Lax`,
 * every sibling `*.phareim.no` app is same-site and browsers attach the cookie
 * on cross-origin same-site POSTs without CORS preflight.
 *
 * Defense layers:
 * 1. Exempts safe methods (GET/HEAD/OPTIONS), `/api/internal/*` (Bearer-authed),
 *    and explicit `X-MCP-Token` API callers.
 * 2. Browser requests with `Origin` or `Referer` must match Reader's exact origin.
 * 3. Browser requests with `Sec-Fetch-Site` must be `same-origin` or `none`
 *    (blocks `same-site` sibling subdomains and `cross-site` forms/fetches, while
 *    allowing server-to-server Worker service bindings from auth.phareim.no and
 *    thoughts.phareim.no which send neither `Origin` nor `Sec-Fetch-Site`).
 * 4. Rejects form/plain simple content types (`application/x-www-form-urlencoded`,
 *    `multipart/form-data`, `text/plain`) with 415.
 */

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const BLOCKED_CONTENT_TYPES = [
  'application/x-www-form-urlencoded',
  'multipart/form-data',
  'text/plain',
]

function expectedOrigin(event: any): string {
  const url = getRequestURL(event)
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/.test(url.hostname)
  if (url.protocol === 'http:' && !local) {
    url.protocol = 'https:'
  }
  return url.origin
}

export default defineEventHandler((event) => {
  const method = (event.method || 'GET').toUpperCase()
  if (SAFE_METHODS.has(method)) return

  const pathname = getRequestURL(event).pathname
  if (!pathname.startsWith('/api/')) return
  if (pathname.startsWith('/api/internal/')) return
  if (getHeader(event, 'x-mcp-token')) return

  const secFetchSite = (getHeader(event, 'sec-fetch-site') || '').toLowerCase().trim()
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    throw createError({ statusCode: 403, statusMessage: 'Cross-origin request blocked' })
  }

  const origin = (getHeader(event, 'origin') || '').trim()
  const expected = expectedOrigin(event)
  if (origin) {
    if (origin !== expected) {
      throw createError({ statusCode: 403, statusMessage: 'Invalid request origin' })
    }
  } else {
    const referer = (getHeader(event, 'referer') || '').trim()
    if (referer) {
      let refOrigin = ''
      try {
        refOrigin = new URL(referer).origin
      } catch {
        throw createError({ statusCode: 403, statusMessage: 'Invalid request referer' })
      }
      if (refOrigin !== expected) {
        throw createError({ statusCode: 403, statusMessage: 'Invalid request referer' })
      }
    }
  }

  const contentType = (getHeader(event, 'content-type') || '').toLowerCase().split(';')[0].trim()
  if (contentType && BLOCKED_CONTENT_TYPES.includes(contentType)) {
    throw createError({ statusCode: 415, statusMessage: 'Unsupported content type' })
  }
})
