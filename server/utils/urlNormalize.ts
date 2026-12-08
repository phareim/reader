/**
 * URL and title normalization for cross-source dedup across RSS, Found,
 * email newsletters, and YouTube.
 *
 * The same link often arrives from multiple channels under different guids —
 * e.g., an Anthropic blog post in both Anthropic News RSS and Daring Fireball,
 * a Substack essay in RSS + email + X bookmark, or a YouTube talk shared via
 * youtu.be and subscribed via its channel feed.
 *
 * Normalization is deliberately conservative: identical pages must collide,
 * while two different pages (or bare sponsor homepages) never collapse.
 */

import { extractYouTubeVideoId } from '~/utils/youtube'

// Query params that only ever carry tracking/attribution — safe to strip
// on any host. Deliberately NOT stripping short ambiguous keys like `t`, `r`,
// or `s` globally (`t` is a timestamp; `s` is search on WordPress sites).
const TRACKING_PARAMS = new Set([
  'fbclid', 'gclid', 'dclid', 'msclkid', 'twclid', 'igshid', 'igsh',
  'mc_cid', 'mc_eid', 'ref_src', 'ref_url', 'cmpid', 'smid', 'sref',
  'guccounter', 'guce_referrer', 'guce_referrer_sig', 'si',
  'publication_id', 'isfreemail', 'triedredirect', 'open_in_app',
  'mkt_tok', 'ck_subscriber_id', '_hsenc', '_hsmi', 'vero_id',
  'oly_enc_id', 'oly_anon_id', 'ns_mchannel', 'ns_source', 'ns_campaign',
])

/** Hosts whose canonical page is fully identified by the path alone.
 *  (NOT news.ycombinator.com — its pages live in the `id` param.) */
const PATH_ONLY_HOSTS = new Set(['x.com'])

const HOST_ALIASES: Record<string, string> = {
  'twitter.com': 'x.com',
  'mobile.twitter.com': 'x.com',
  'mobile.x.com': 'x.com',
  'fxtwitter.com': 'x.com',
  'vxtwitter.com': 'x.com',
  'old.reddit.com': 'reddit.com',
  'm.reddit.com': 'reddit.com',
  'np.reddit.com': 'reddit.com',
  'm.youtube.com': 'youtube.com',
  'music.youtube.com': 'youtube.com',
  'en.m.wikipedia.org': 'en.wikipedia.org',
  'no.m.wikipedia.org': 'no.wikipedia.org',
}

/**
 * Canonicalize a URL to a comparison key: scheme dropped (http/https equal),
 * `www.` and mirror/mobile hosts folded, real 11-char YouTube videos folded
 * across youtu.be/shorts/embed/live/watch, fragment dropped, tracking params
 * stripped, remaining params sorted, trailing slash trimmed.
 * Returns null for anything that doesn't parse as an http(s) URL.
 */
export function normalizeUrl(raw: string): string | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null

  // Canonicalize real YouTube videos across youtu.be, m.youtube.com, /shorts/,
  // /embed/, /live/, and timestamped watch URLs.
  const ytId = extractYouTubeVideoId(raw)
  if (ytId) {
    return `youtube.com/watch?v=${ytId}`
  }

  let host = u.hostname.toLowerCase()
  if (host.startsWith('www.')) host = host.slice(4)
  host = HOST_ALIASES[host] || host

  let path = u.pathname
  // Strip trailing /amp or /amp/ variant suffix on article paths
  if (path.length > 5 && /\/amp\/?$/i.test(path)) {
    path = path.replace(/\/amp\/?$/i, '')
  }
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)

  const isSubstackHost = host === 'substack.com' || host.endsWith('.substack.com')

  let query = ''
  if (!PATH_ONLY_HOSTS.has(host)) {
    const params = [...u.searchParams.entries()]
      .filter(([key]) => {
        const k = key.toLowerCase()
        if (k.startsWith('utm_')) return false
        if (TRACKING_PARAMS.has(k)) return false
        // Substack emails attach `?r=<referral>&post_id=...`
        if (isSubstackHost && (k === 'r' || k === 'post_id' || k === 'utm_campaign')) return false
        return true
      })
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    if (params.length) {
      query = '?' + params.map(([k, v]) => `${k}=${v}`).join('&')
    }
  }

  return `${host}${path}${query}`
}

/**
 * True when a normalized URL identifies a specific article/post/video worth
 * cross-feed deduping. Excludes filler URLs (`reader.phareim.no/`) and bare
 * root homepages (`example.com/`) which link-blogs reuse across unrelated
 * posts or sponsor spots.
 */
export function isDedupableUrlNorm(urlNorm: string | null | undefined): boolean {
  if (!urlNorm) return false
  if (urlNorm === 'reader.phareim.no/' || urlNorm.startsWith('reader.phareim.no/?')) return false
  // Bare homepage with no path segment and no query string (e.g. `mux.com/`)
  const slashIdx = urlNorm.indexOf('/')
  if (slashIdx === -1) return false
  const rest = urlNorm.slice(slashIdx)
  if (rest === '/') return false
  return true
}

/**
 * Conservative title fingerprint for cross-feed near-duplicate detection
 * (syndicated copies or redirected links with identical editorial titles
 * published within ±72h). Returns null for short/generic titles.
 */
export function normalizeTitleKey(title: string | null | undefined): string | null {
  if (!title) return null
  let s = title
    .replace(/^\s*(?:(?:fwd?|re|sv|vs)\s*:\s*)+/i, '')
    .replace(/\s+[|\u2014\u2013-]\s+[^|\u2014\u2013-]{2,40}$/, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (s.length < 24) return null
  const words = s.split(' ')
  if (words.length < 4) return null
  return s
}
