import { hasValidSession } from '~/server/utils/session'
import { parseSafeOutboundUrl, readBytesLimited, safeFetch } from '~/server/utils/safeUrl'
import { PROXY_WIDTHS } from '~/utils/imageProxy'

/**
 * GET /api/img?w=<width>&u=<remote image url>
 *
 * Width-capped WebP copies of remote raster article images, via the Worker's
 * Cloudflare Images binding (`IMAGES` in wrangler.toml). Clients build these
 * URLs with utils/imageProxy.ts.
 *
 * Security invariants:
 * - Requires a valid session BEFORE returning cached or fetched responses.
 * - Rejects SVG (415) and non-raster MIME types so untrusted markup can never
 *   execute in reader.phareim.no's origin.
 * - Emits sandbox CSP + nosniff + same-site CORP on every proxied response.
 * - Enforces streaming byte cap (handles chunked responses without Content-Length)
 *   and validates redirect hops against private hosts.
 * - Never emits a 302 fallback for top-level document navigations (prevents
 *   open redirect abuse while keeping <img> fallbacks resilient).
 */

const PASSTHROUGH_BYTES = 150 * 1024
const MAX_UPSTREAM_BYTES = 25 * 1024 * 1024
const UPSTREAM_TIMEOUT_MS = 10_000
const YEAR = 60 * 60 * 24 * 365

const ALLOWED_RASTER_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
])

const IMAGE_SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': "default-src 'none'; sandbox",
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-site',
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const src = String(query.u || '')
  const width = Number(query.w)

  const upstreamUrl = parseSafeOutboundUrl(src)
  if (!upstreamUrl) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid image URL' })
  }
  if (!PROXY_WIDTHS.includes(width)) {
    throw createError({ statusCode: 400, statusMessage: 'Unsupported width' })
  }

  // Always check session before reading edge cache or hitting upstream:
  // protects private/newsletter image URLs from unauthenticated reads while
  // keeping upstream fetch & Cloudflare Images quota savings on cache hits.
  if (!(await hasValidSession(event))) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const cf = event.context.cloudflare
  const cache: Cache | undefined = (globalThis as any).caches?.default
  const cacheKey = new Request(getRequestURL(event).toString())

  const hit = await cache?.match(cacheKey)
  if (hit) {
    const h = new Headers(hit.headers)
    h.set('cache-control', `private, max-age=${YEAR}, immutable`)
    return new Response(hit.body, { status: hit.status, headers: h })
  }

  const respond = async (body: BodyInit, contentType: string, mode: string) => {
    const baseHeaders = {
      'content-type': contentType,
      'x-reader-img': mode,
      ...IMAGE_SECURITY_HEADERS,
    }
    if (cache) {
      const cacheRes = new Response(body, {
        headers: { ...baseHeaders, 'cache-control': `public, max-age=${YEAR}, immutable` },
      })
      const put = cache.put(cacheKey, cacheRes).catch(() => {})
      cf?.context?.waitUntil ? cf.context.waitUntil(put) : await put
    }
    return new Response(body, {
      headers: { ...baseHeaders, 'cache-control': `private, max-age=${YEAR}, immutable` },
    })
  }

  // Fallback redirect for broken/blocked <img> loads — never for top-level
  // document navigations (blocks open-redirect phishing via /api/img).
  const isDocumentNav = (getHeader(event, 'sec-fetch-dest') || '').toLowerCase() === 'document'
  const fallback = () => {
    if (isDocumentNav) {
      return new Response('Image unavailable', {
        status: 502,
        headers: { 'cache-control': 'no-store', ...IMAGE_SECURITY_HEADERS },
      })
    }
    return new Response(null, {
      status: 302,
      headers: {
        location: upstreamUrl.toString(),
        'cache-control': 'private, max-age=86400',
        ...IMAGE_SECURITY_HEADERS,
      },
    })
  }

  let upstream: Response
  try {
    upstream = await safeFetch(upstreamUrl.toString(), {
      headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.8' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })
  } catch {
    return fallback()
  }

  const rawType = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (rawType === 'image/svg+xml' || rawType.includes('svg')) {
    await upstream.body?.cancel().catch(() => {})
    return new Response('SVG images are not proxied', {
      status: 415,
      headers: { 'cache-control': 'no-store', ...IMAGE_SECURITY_HEADERS },
    })
  }

  const declared = Number(upstream.headers.get('content-length') || 0)
  if (!upstream.ok || !ALLOWED_RASTER_MIME.has(rawType) || declared > MAX_UPSTREAM_BYTES) {
    await upstream.body?.cancel().catch(() => {})
    return fallback()
  }

  const original = await readBytesLimited(upstream, MAX_UPSTREAM_BYTES)
  if (!original) {
    return fallback()
  }

  let body: Uint8Array | ArrayBuffer = original
  let contentType = rawType === 'image/jpg' ? 'image/jpeg' : rawType
  let mode = 'passthrough'

  // GIFs may be animated — pass them through untouched.
  const transformable = contentType !== 'image/gif'
  const images = cf?.env?.IMAGES
  if (images && transformable && original.byteLength > PASSTHROUGH_BYTES) {
    try {
      const out = await images
        .input(new Blob([original]).stream())
        .transform({ width, fit: 'scale-down' })
        .output({ format: 'image/webp', quality: 80 })
      const res: Response = out.response()
      const transformed = await res.arrayBuffer()
      if (transformed.byteLength < original.byteLength) {
        body = transformed
        contentType = 'image/webp'
        mode = 'webp'
      }
    } catch {
      // Quota spent or an input Images can't read — serve the original.
    }
  }

  return respond(body as BodyInit, contentType, mode)
})
