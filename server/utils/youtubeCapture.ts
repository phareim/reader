/**
 * Clean single-video YouTube capture for `POST /api/feeds/add-smart` and
 * manual/inbox captures.
 *
 * Uses YouTube's public oEmbed endpoint (free, no API key, no consent wall)
 * plus a best-effort watch-page description sniff to build a rich article card
 * with title, channel author, high-res thumbnail, chapter-linked description
 * HTML, and canonical watch URL.
 */

import {
  extractYouTubeVideoId,
  formatYouTubeDescriptionHtml,
  isYouTubeShort,
  youtubeCanonicalUrl,
  youtubeThumbnailUrl,
} from '~/utils/youtube'
import { decodeEntities } from '~/server/utils/htmlEntities'

export interface CapturedYouTubeVideo {
  videoId: string
  title: string
  url: string
  author?: string
  description?: string
  content: string
  imageUrl: string
  isShort: boolean
}

function extractShortDescriptionFromHtml(html: string): string | undefined {
  // Prefer the full JSON shortDescription inside ytInitialPlayerResponse
  const m = html.match(/"shortDescription"\s*:\s*"((?:\\.|[^"\\])*)"/)
  if (m?.[1]) {
    try {
      const parsed = JSON.parse(`"${m[1]}"`)
      if (typeof parsed === 'string' && parsed.trim()) return parsed.trim()
    } catch {
      // fall through to meta tag
    }
  }
  const og =
    html.match(/<meta\s+(?:property|name)=["'](?:og:description|description)["']\s+content=["']([^"']+)["']/i) ||
    html.match(/<meta\s+content=["']([^"']+)["']\s+(?:property|name)=["'](?:og:description|description)["']/i)
  return og?.[1] ? decodeEntities(og[1]).trim() : undefined
}

/**
 * Capture metadata + clean description HTML for a YouTube video URL.
 * Returns null if `rawUrl` is not a YouTube video URL.
 */
export async function captureYouTubeVideo(rawUrl: string): Promise<CapturedYouTubeVideo | null> {
  const videoId = extractYouTubeVideoId(rawUrl)
  if (!videoId) return null

  const canonical = youtubeCanonicalUrl(videoId)
  const short = isYouTubeShort(rawUrl)
  const fallbackThumb = youtubeThumbnailUrl(videoId)

  let title = ''
  let author: string | undefined
  let imageUrl = fallbackThumb
  let rawDescription: string | undefined

  // 1. oEmbed (reliable title + channel author + thumbnail)
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonical)}&format=json`
    const res = await fetch(oembedUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; TheReader/1.0)' },
      signal: AbortSignal.timeout(8_000),
    })
    if (res.ok) {
      const data = await res.json() as {
        title?: string
        author_name?: string
        thumbnail_url?: string
      }
      if (data.title) title = data.title.trim()
      if (data.author_name) author = data.author_name.trim()
      if (data.thumbnail_url && /^https?:\/\//i.test(data.thumbnail_url)) {
        imageUrl = data.thumbnail_url
      }
    }
  } catch {
    // Fall through to watch-page metadata
  }

  // 2. Best-effort watch page fetch for full description + chapter timestamps
  try {
    const res = await fetch(canonical, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TheReader/1.0; +https://reader.phareim.no)',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(8_000),
    })
    if (res.ok) {
      const html = await res.text()
      rawDescription = extractShortDescriptionFromHtml(html)
      if (!title) {
        const ogTitle =
          html.match(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i)?.[1] ||
          html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]
        if (ogTitle) title = decodeEntities(ogTitle).replace(/\s*-\s*YouTube$/i, '').trim()
      }
    }
  } catch {
    // Keep oEmbed metadata — fail soft
  }

  const finalTitle = title || `YouTube video (${videoId})`
  const summary = rawDescription
    ? rawDescription.replace(/\s+/g, ' ').trim().slice(0, 360)
    : author
      ? `Video by ${author}`
      : undefined

  return {
    videoId,
    title: finalTitle,
    url: canonical,
    author,
    description: summary,
    content: formatYouTubeDescriptionHtml(rawDescription, videoId, { author, isShort: short }),
    imageUrl,
    isShort: short,
  }
}
