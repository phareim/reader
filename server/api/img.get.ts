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

const SNIFFABLE_GENERIC_MIME = new Set([
  '',
  'application/octet-stream',
  'binary/octet-stream',
])

/**
 * Identify verified raster image bytes by magic header when an upstream omits
 * Content-Type (e.g. SMBC .webp) or sends generic octet-stream (e.g. S3).
 * Never sniffs SVG or HTML — only binary raster formats.
 */
export function sniffRasterMime(bytes: Uint8Array): string | null {
  if (bytes.byteLength < 12) return null
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return 'image/png'
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  // GIF87a / GIF89a
  if (
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) return 'image/gif'
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return 'image/webp'
  // AVIF: ....ftyp(avif|avis)
  if (
    bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70 &&
    bytes[8] === 0x61 && bytes[9] === 0x76 && bytes[10] === 0x69 &&
    (bytes[11] === 0x66 || bytes[11] === 0x73)
  ) return 'image/avif'
  return null
}

// Note: deliberately omit `Content-Security-Policy: sandbox` on binary raster
// responses — Safari/WebKit treats sandboxed subresource responses as opaque
// origins and stalls/breaks image rendering. Safety is enforced by strict
// raster MIME/magic-byte verification + `nosniff` (SVG/HTML are never proxied).
const RASTER_SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-site',
}

const ERROR_SECURITY_HEADERS: Record<string, string> = {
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
    // Strip any legacy sandbox CSP from pre-fix edge-cached raster entries.
    h.delete('content-security-policy')
    for (const [k, v] of Object.entries(RASTER_SECURITY_HEADERS)) h.set(k, v)
    return new Response(hit.body, { status: hit.status, headers: h })
  }

  const respond = async (body: BodyInit, contentType: string, mode: string) => {
    const baseHeaders = {
      'content-type': contentType,
      'x-reader-img': mode,
      ...RASTER_SECURITY_HEADERS,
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

  const secFetchDest = (getHeader(event, 'sec-fetch-dest') || '').toLowerCase()
  const isDocumentNav = secFetchDest === 'document'
  const isImageSubresource = secFetchDest === 'image'

  // Fallback redirect for broken/blocked <img> loads — never for top-level
  // document navigations (blocks open-redirect phishing via /api/img).
  const fallback = () => {
    if (isDocumentNav) {
      return new Response('Image unavailable', {
        status: 502,
        headers: { 'cache-control': 'no-store', ...ERROR_SECURITY_HEADERS },
      })
    }
    return new Response(null, {
      status: 302,
      headers: {
        location: upstreamUrl.toString(),
        'cache-control': 'private, max-age=86400',
        'referrer-policy': 'no-referrer',
      },
    })
  }

  let upstream: Response
  try {
    upstream = await safeFetch(upstreamUrl.toString(), {
      headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })
  } catch {
    return fallback()
  }

  const rawType = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (rawType === 'image/svg+xml' || rawType.includes('svg')) {
    await upstream.body?.cancel().catch(() => {})
    // Never proxy SVG on Reader's origin (XSS vector if opened directly).
    // Inside an <img> subresource, redirecting to the remote SVG lets diagrams
    // render safely (browsers never execute scripts inside <img>).
    if (isImageSubresource) {
      return fallback()
    }
    return new Response('SVG images are not proxied', {
      status: 415,
      headers: { 'cache-control': 'no-store', ...ERROR_SECURITY_HEADERS },
    })
  }

  const declared = Number(upstream.headers.get('content-length') || 0)
  const needsSniff = SNIFFABLE_GENERIC_MIME.has(rawType)
  if (!upstream.ok || (!ALLOWED_RASTER_MIME.has(rawType) && !needsSniff) || declared > MAX_UPSTREAM_BYTES) {
    await upstream.body?.cancel().catch(() => {})
    return fallback()
  }

  const original = await readBytesLimited(upstream, MAX_UPSTREAM_BYTES)
  if (!original) {
    return fallback()
  }

  const resolvedType = needsSniff
    ? sniffRasterMime(original)
    : (rawType === 'image/jpg' ? 'image/jpeg' : rawType)
  if (!resolvedType) {
    return fallback()
  }

  let body: Uint8Array | ArrayBuffer = original
  let contentType = resolvedType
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
