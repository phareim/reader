/**
 * Tracking-redirect unwrapping shared by email rigs.
 *
 * Many newsletter platforms wrap every link in a redirect whose real
 * target is recoverable without a network fetch — it's simply
 * URL-encoded into the wrapper's path. Unwrapping at ingest time makes
 * the stored body readable, the card URL honest, and drops the
 * click-tracking round-trip for the reader.
 */

/**
 * SES/Sendy-style `…/CL0/<encoded target>/<n>/<token>` wrappers
 * (TLDR's tracking.tldrnewsletter.com uses this shape). The target sits
 * percent-encoded between `/CL0/` and the next path segment.
 */
export function unwrapCl0(url: string): string {
  const m = url.match(/\/CL0\/(.+?)\/\d+\//)
  if (!m) return url
  try {
    const target = decodeURIComponent(m[1])
    return /^https?:\/\//i.test(target) ? target : url
  } catch {
    return url
  }
}

function decodeBase64UrlUtf8(input: string): string | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/')
    const pad = normalized.length % 4 ? '='.repeat(4 - (normalized.length % 4)) : ''
    const b64 = normalized + pad
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(b64, 'base64').toString('utf8')
    }
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

/**
 * Unwrap Mailchimp's `click.mailchimp.com/track/click/...?...p=<base64 json>`
 * redirects where the inner `p` JSON string carries `{ url: "https://..." }`.
 * Pure string/base64 decode — zero network calls.
 */
export function unwrapMailchimp(url: string): string {
  let u: URL
  try {
    u = new URL(url.replace(/&amp;/g, '&'))
  } catch {
    return url
  }
  const host = u.hostname.toLowerCase()
  if (host !== 'click.mailchimp.com' && !host.endsWith('.click.mailchimp.com')) return url
  const p = u.searchParams.get('p')
  if (!p) return url
  const decoded = decodeBase64UrlUtf8(p)
  if (!decoded) return url
  try {
    const outer = JSON.parse(decoded) as { p?: string; url?: string }
    if (typeof outer.url === 'string' && /^https?:\/\//i.test(outer.url)) return outer.url
    if (typeof outer.p === 'string') {
      const inner = JSON.parse(outer.p) as { url?: string }
      if (typeof inner.url === 'string' && /^https?:\/\//i.test(inner.url)) return inner.url
    }
  } catch {
    // malformed payload — leave untouched
  }
  return url
}

/**
 * Clean Substack newsletter links:
 * - `open.substack.com/pub/<pub>/p/<slug>` → `https://<pub>.substack.com/p/<slug>`
 * - Strips email referral/tracking query params (`r`, `utm_*`, `isFreemail`,
 *   `publication_id`, `post_id`, `triedRedirect`, `open_in_app`, `token`).
 */
export function unwrapSubstack(url: string): string {
  let u: URL
  try {
    u = new URL(url.replace(/&amp;/g, '&'))
  } catch {
    return url
  }
  const host = u.hostname.toLowerCase()
  const isSubstack = host === 'substack.com' || host.endsWith('.substack.com')
  if (!isSubstack) return url

  // Fold open.substack.com/pub/<pub>/p/<slug> to canonical <pub>.substack.com/p/<slug>
  if (host === 'open.substack.com') {
    const m = u.pathname.match(/^\/pub\/([a-z0-9-]+)\/p\/([^/]+)/i)
    if (m) {
      return `https://${m[1].toLowerCase()}.substack.com/p/${m[2]}`
    }
  }

  // Only strip tracking params on post/home links (never break redirect/unsubscribe tokens)
  if (/^\/p\/[^/]+/.test(u.pathname)) {
    const drop = new Set([
      'r', 'isfreemail', 'publication_id', 'post_id', 'triedredirect',
      'open_in_app', 'token', 'utm_source', 'utm_medium', 'utm_campaign',
      'utm_content', 'utm_term', 'play_audio',
    ])
    for (const key of Array.from(u.searchParams.keys())) {
      const k = key.toLowerCase()
      if (drop.has(k) || k.startsWith('utm_')) u.searchParams.delete(key)
    }
    return u.toString()
  }

  return url
}

/**
 * Unwrap generic newsletter click-trackers that place the target URL in a
 * `url=` or `u=` query param (e.g. Beehiiv, ConvertKit, Mailgun, SendGrid).
 */
export function unwrapQueryRedirect(url: string): string {
  let u: URL
  try {
    u = new URL(url.replace(/&amp;/g, '&'))
  } catch {
    return url
  }
  const host = u.hostname.toLowerCase()
  const isTracker =
    host.includes('mail.beehiiv.com') ||
    host.includes('convertkit-mail') ||
    host.includes('customeriomail') ||
    host.includes('list-manage.com')
  if (!isTracker) return url
  const target = u.searchParams.get('url') || u.searchParams.get('u')
  if (target && /^https?:\/\//i.test(target)) return target
  return url
}

/** Apply an unwrapper to every href in an HTML body. */
export function unwrapHrefs(html: string, unwrap: (url: string) => string): string {
  return html.replace(/href=(["'])(https?:\/\/[^"']+)\1/gi, (all, quote, url) => {
    const target = unwrap(url)
    return target === url ? all : `href=${quote}${target}${quote}`
  })
}

/**
 * Drop 1×1/2×2 open-tracker images. Only removes an <img> that declares
 * a tiny width or height attribute — a conservative match that can't
 * touch real imagery.
 */
export function stripTrackingPixels(html: string): string {
  return html.replace(/<img\b[^>]*>/gi, (tag) => {
    const dim = (attr: string) => tag.match(new RegExp(`\\b${attr}=["']?(\\d+)`, 'i'))?.[1]
    const w = dim('width')
    const h = dim('height')
    return (w !== undefined && Number(w) <= 2) || (h !== undefined && Number(h) <= 2) ? '' : tag
  })
}
