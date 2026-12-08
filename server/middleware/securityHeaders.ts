import { defineEventHandler, getHeader, setResponseHeader, getRequestURL } from 'h3'

/**
 * Baseline security headers for every Reader response.
 * `/api/img` sets its own stricter `sandbox` CSP directly on the Response it
 * returns, so this middleware skips overriding `/api/img`.
 */
const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' https: http: data: blob:",
  "media-src 'self' https: blob:",
  "frame-src https://www.youtube-nocookie.com",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ')

export default defineEventHandler((event) => {
  const pathname = getRequestURL(event).pathname
  if (pathname === '/api/img') return

  setResponseHeader(event, 'x-content-type-options', 'nosniff')
  setResponseHeader(event, 'x-frame-options', 'DENY')
  setResponseHeader(event, 'referrer-policy', 'strict-origin-when-cross-origin')

  if (!pathname.startsWith('/api/')) {
    setResponseHeader(event, 'content-security-policy', PAGE_CSP)
  } else if (!getHeader(event, 'content-security-policy')) {
    setResponseHeader(event, 'content-security-policy', "default-src 'none'; frame-ancestors 'none'")
  }
})
