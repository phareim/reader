/**
 * URL scheme / private-host validation and bounded stream readers for
 * outbound fetches (RSS feeds, full-text articles, blogroll crawls, images).
 */

const PRIVATE_HOST_RE = /^(localhost|.*\.localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|::1|\[::1\]|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|fc[0-9a-f]{2}:|fd[0-9a-f]{2}:|fe80:)$/i

export function isPrivateHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return PRIVATE_HOST_RE.test(h) || h.endsWith('.internal') || h.endsWith('.local')
}

/** True iff `raw` parses as an http:// or https:// URL (rejects javascript:, data:, file:, etc.). */
export function isHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw.trim()) return false
  try {
    const u = new URL(raw.trim())
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

/** Return the normalized http(s) URL string, or null if invalid / unsafe scheme. */
export function sanitizeHttpUrl(raw: unknown): string | null {
  if (!isHttpUrl(raw)) return null
  return new URL(raw.trim()).toString()
}

/** Parse and validate an outbound http(s) URL, rejecting loopback/RFC1918/link-local hosts. */
export function parseSafeOutboundUrl(raw: string): URL | null {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (isPrivateHostname(u.hostname)) return null
    return u
  } catch {
    return null
  }
}

/**
 * Read a Response body as a Uint8Array with a hard byte cap, even when the
 * upstream uses chunked transfer encoding without Content-Length.
 * Returns null (and cancels the stream) if the response exceeds `maxBytes`.
 */
export async function readBytesLimited(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get('content-length') || 0)
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => {})
    return null
  }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer())
    return buf.byteLength > maxBytes ? null : buf
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
  } catch {
    await reader.cancel().catch(() => {})
    return null
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

/**
 * Fetch an external URL safely: validates every redirect hop against private
 * hosts and non-http schemes (max 5 redirects).
 */
export async function safeFetch(
  rawUrl: string,
  init: RequestInit = {},
  maxRedirects = 5
): Promise<Response> {
  let current = parseSafeOutboundUrl(rawUrl)
  if (!current) throw new Error('Invalid or private URL')

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(current.toString(), { ...init, redirect: 'manual' })
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      await res.body?.cancel().catch(() => {})
      if (!loc) return res
      let next: URL
      try {
        next = new URL(loc, current)
      } catch {
        throw new Error('Invalid redirect target')
      }
      if ((next.protocol !== 'http:' && next.protocol !== 'https:') || isPrivateHostname(next.hostname)) {
        throw new Error('Blocked redirect target')
      }
      current = next
      continue
    }
    return res
  }
  throw new Error('Too many redirects')
}
