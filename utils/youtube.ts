/**
 * Pure YouTube URL detection, canonicalization, thumbnail, and description
 * formatting helpers shared by server (urlNormalize, feedDiscovery, feedRigs,
 * add-smart) and client (ArticleCard, MiniCard, YouTubePlayer).
 */

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/
const CHANNEL_ID_RE = /^UC[a-zA-Z0-9_-]{20,}$/
const PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,}$/

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
])

export function isYouTubeHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === 'youtu.be' || host === 'www.youtu.be' || YOUTUBE_HOSTS.has(host)
}

/**
 * Extract the 11-char YouTube video ID from any watch, short, embed, live, or
 * youtu.be URL. Returns null for channels, playlists, or non-YouTube URLs.
 */
export function extractYouTubeVideoId(raw: string | null | undefined): string | null {
  if (!raw) return null
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  const host = u.hostname.toLowerCase()

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const seg = u.pathname.replace(/^\/+/, '').split('/')[0]
    return seg && VIDEO_ID_RE.test(seg) ? seg : null
  }

  if (!YOUTUBE_HOSTS.has(host)) return null

  const path = u.pathname.replace(/\/+$/, '')
  if (path === '/watch' || path === '/watch/') {
    const v = u.searchParams.get('v')
    return v && VIDEO_ID_RE.test(v) ? v : null
  }

  const m = path.match(/^\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})(?:\/|$)/)
  if (m && VIDEO_ID_RE.test(m[1])) return m[1]

  return null
}

/** True when a URL points specifically at a YouTube Short. */
export function isYouTubeShort(raw: string | null | undefined): boolean {
  if (!raw) return false
  try {
    const u = new URL(raw)
    return YOUTUBE_HOSTS.has(u.hostname.toLowerCase()) && /^\/shorts\/[a-zA-Z0-9_-]{11}/.test(u.pathname)
  } catch {
    return false
  }
}

/** Canonical watch URL for a YouTube video ID. */
export function youtubeCanonicalUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`
}

/** Privacy-enhanced embed URL (loaded only on explicit user click). */
export function youtubeEmbedUrl(videoId: string, opts: { autoplay?: boolean } = {}): string {
  const params = new URLSearchParams({ rel: '0', modestbranding: '1' })
  if (opts.autoplay) params.set('autoplay', '1')
  return `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`
}

/** Reliable HD-aspect thumbnail URL (hqdefault always exists for every video). */
export function youtubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
}

/**
 * Direct RSS/Atom feed URL when a YouTube URL already carries a channel_id or
 * playlist_id (zero extra network fetches required). Returns null for @handles
 * or /c/ custom URLs that need one HTML fetch to discover their UC channel ID.
 */
export function directYouTubeFeedUrl(raw: string | null | undefined): {
  feedUrl: string
  kind: 'channel' | 'playlist'
  id: string
} | null {
  if (!raw) return null
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (!YOUTUBE_HOSTS.has(u.hostname.toLowerCase())) return null

  const path = u.pathname.replace(/\/+$/, '')

  // Already a YouTube Atom feed URL
  if (path === '/feeds/videos.xml') {
    const cid = u.searchParams.get('channel_id')
    if (cid && CHANNEL_ID_RE.test(cid)) {
      return { feedUrl: `https://www.youtube.com/feeds/videos.xml?channel_id=${cid}`, kind: 'channel', id: cid }
    }
    const pid = u.searchParams.get('playlist_id')
    if (pid && PLAYLIST_ID_RE.test(pid)) {
      return { feedUrl: `https://www.youtube.com/feeds/videos.xml?playlist_id=${pid}`, kind: 'playlist', id: pid }
    }
    return null
  }

  // Direct /channel/UC...
  const ch = path.match(/^\/channel\/(UC[a-zA-Z0-9_-]{20,})(?:\/.*)?$/)
  if (ch) {
    return {
      feedUrl: `https://www.youtube.com/feeds/videos.xml?channel_id=${ch[1]}`,
      kind: 'channel',
      id: ch[1],
    }
  }

  // Dedicated playlist URL (never hijack a watch?v=...&list=... video URL)
  if (path === '/playlist') {
    const list = u.searchParams.get('list')
    if (list && PLAYLIST_ID_RE.test(list)) {
      return {
        feedUrl: `https://www.youtube.com/feeds/videos.xml?playlist_id=${list}`,
        kind: 'playlist',
        id: list,
      }
    }
  }

  return null
}

/** True when a URL looks like a YouTube channel/handle page needing channel_id discovery. */
export function isYouTubeChannelPageUrl(raw: string | null | undefined): boolean {
  if (!raw) return false
  try {
    const u = new URL(raw)
    if (!YOUTUBE_HOSTS.has(u.hostname.toLowerCase())) return false
    const path = u.pathname.replace(/\/+$/, '')
    return /^\/(?:@[^/]+|c\/[^/]+|user\/[^/]+)(?:\/(?:videos|featured|streams|shorts))?$/i.test(path)
  } catch {
    return false
  }
}

/**
 * Extract a UC... channel ID from YouTube channel HTML when `<link rel="alternate">`
 * is absent or behind a minimal shell.
 */
export function extractYouTubeChannelIdFromHtml(html: string): string | null {
  if (!html) return null
  const patterns = [
    /youtube\.com\/feeds\/videos\.xml\?channel_id=(UC[a-zA-Z0-9_-]{20,})/,
    /"externalId"\s*:\s*"(UC[a-zA-Z0-9_-]{20,})"/,
    /"browseId"\s*:\s*"(UC[a-zA-Z0-9_-]{20,})"/,
    /"channelId"\s*:\s*"(UC[a-zA-Z0-9_-]{20,})"/,
    /itemprop=["']identifier["'][^>]+content=["'](UC[a-zA-Z0-9_-]{20,})["']/i,
  ]
  for (const re of patterns) {
    const m = html.match(re)
    if (m?.[1] && CHANNEL_ID_RE.test(m[1])) return m[1]
  }
  return null
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Linkify plain http(s) URLs in escaped text while keeping trailing punctuation outside. */
function linkifyEscaped(escaped: string): string {
  return escaped.replace(/https?:\/\/[^\s<>"')]+/g, (raw) => {
    const trimmed = raw.replace(/[.,;:!?]+$/, '')
    const tail = raw.slice(trimmed.length)
    return `<a href="${trimmed}" target="_blank" rel="noopener noreferrer">${trimmed}</a>${tail}`
  })
}

const TIMESTAMP_LINE_RE = /^(\d{1,2}:\d{2}(?::\d{2})?)\s*(?:[-–—|:]\s*|\s+)(.+)$/

function timestampToSeconds(ts: string): number {
  const parts = ts.split(':').map(Number)
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return parts[0] * 60 + parts[1]
}

/**
 * Turn a raw YouTube video description into calm, readable HTML:
 * - Recognizes chapter timestamp lists (`00:00 Intro`, `12:34 Deep dive`) and
 *   links each timestamp directly to `?t=<sec>` on YouTube.
 * - Splits blank-line paragraphs and linkifies URLs cleanly.
 * - Drops noisy hashtag-only footer spam lines.
 */
export function formatYouTubeDescriptionHtml(
  description: string | null | undefined,
  videoId: string,
  meta?: { author?: string | null; isShort?: boolean },
): string {
  const watchBase = youtubeCanonicalUrl(videoId)
  const raw = (description || '').replace(/\r\n?/g, '\n').trim()
  if (!raw) {
    const byline = meta?.author ? ` by ${escapeHtml(meta.author)}` : ''
    const label = meta?.isShort ? 'YouTube Short' : 'YouTube video'
    return `<p>${label}${byline}. <a href="${watchBase}" target="_blank" rel="noopener noreferrer">Watch on YouTube</a>.</p>`
  }

  const blocks = raw.split(/\n{2,}/)
  const out: string[] = []

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    if (!lines.length) continue

    // Drop trailing pure-hashtag spam lines like "#ai #tech #coding"
    if (lines.every((l) => /^(?:#[\p{L}\p{N}_-]+\s*)+$/u.test(l))) continue

    const chapterMatches = lines.map((l) => l.match(TIMESTAMP_LINE_RE))
    const chapterHits = chapterMatches.filter(Boolean).length

    if (chapterHits >= 2 && chapterHits >= Math.ceil(lines.length * 0.6)) {
      const items: string[] = []
      for (let i = 0; i < lines.length; i++) {
        const m = chapterMatches[i]
        if (m) {
          const secs = timestampToSeconds(m[1])
          const href = `${watchBase}&amp;t=${secs}s`
          items.push(
            `<li><a href="${href}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(m[1])}</strong></a> ${linkifyEscaped(escapeHtml(m[2].trim()))}</li>`,
          )
        } else {
          items.push(`<li>${linkifyEscaped(escapeHtml(lines[i]))}</li>`)
        }
      }
      out.push(`<ul>${items.join('')}</ul>`)
    } else {
      const htmlLines = lines.map((l) => linkifyEscaped(escapeHtml(l)))
      out.push(`<p>${htmlLines.join('<br>')}</p>`)
    }
  }

  if (!out.length) {
    return `<p><a href="${watchBase}" target="_blank" rel="noopener noreferrer">Watch on YouTube</a></p>`
  }
  return out.join('\n')
}
