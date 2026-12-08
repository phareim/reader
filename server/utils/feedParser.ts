import { extractFromXml } from '@extractus/feed-extractor'
import { extractImageUrl } from './feedImage'
import { decodeFeedBody } from './feedCharset'
import { rigForUrl } from './feedRigs'
import { bridgeSectionForUrl, buildBridgeXml } from './anthropicBridge'
import { resolveContentUrls } from './resolveContentUrls'
import { sanitizeHttpUrl } from './safeUrl'

const fetchTimeout = Number(process.env.FETCH_TIMEOUT) || 30000

/**
 * The feed XML for a URL. Our own Anthropic bridge feeds are built
 * in-process — a Cloudflare Worker cannot fetch its own hostname, so an
 * HTTP round-trip to /api/bridge/… would fail from inside feed sync.
 */
async function fetchFeedXml(url: string): Promise<string> {
  const bridgeSection = bridgeSectionForUrl(url)
  if (bridgeSection) return buildBridgeXml(bridgeSection)

  // Fetch + decode ourselves instead of letting feed-extractor do it: its
  // charset parsing chokes on malformed Content-Type headers like The
  // Oatmeal's `…; charset=ISO-8859-1; filename=feed.xml`.
  const res = await fetch(url, {
    headers: {
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      'User-Agent': 'Mozilla/5.0 (compatible; TheReader/1.0; +https://reader.phareim.no)'
    },
    signal: AbortSignal.timeout(fetchTimeout)
  })
  if (!res.ok) {
    // Keep feed-extractor's historical message shape (stored in Feed.last_error).
    throw new Error(`Request failed with error code ${res.status}`)
  }
  return decodeFeedBody(await res.arrayBuffer(), res.headers.get('content-type'))
}

export interface ParsedFeed {
  title: string
  description?: string
  siteUrl?: string
  faviconUrl: string
  items: ParsedArticle[]
}

export interface ParsedArticle {
  guid: string
  title: string
  url: string
  author?: string
  content?: string
  summary?: string
  imageUrl?: string
  publishedAt?: Date
  /**
   * The feed body IS the article — set by per-feed rigs (feedRigs/) for
   * link-blogs and self-contained comic feeds; inserts with
   * full_text_status='skipped' so the full-text fetch never fires.
   */
  fullTextComplete?: boolean
}

/**
 * Generate a stable GUID for an article using fallback logic
 */
async function generateGuid(item: any): Promise<string> {
  // Prefer id/guid, then link, then hash of title + pubDate
  if (item.id) return item.id
  if (item.guid) return item.guid
  if (item.link) return item.link

  const hashInput = `${item.title || ''}|${item.pubDate || item.published || ''}`
  if (globalThis.crypto?.subtle) {
    const data = new TextEncoder().encode(hashInput)
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data)
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 32)
  }

  return hashInput
}

/**
 * Extract domain from URL for favicon
 */
function extractDomain(url: string): string {
  try {
    const urlObj = new URL(url)
    return urlObj.hostname
  } catch {
    return ''
  }
}

/**
 * A raw (pre-normalization) entry field from fast-xml-parser: usually a string,
 * but an element with attributes arrives as `{'#text': …, '@_…': …}`.
 */
function rawEntryText(value: any): string | undefined {
  if (typeof value === 'string') return value
  if (value && typeof value['#text'] === 'string') return value['#text']
  return undefined
}

/**
 * Note: HTML sanitization is now done client-side in utils/processArticleContent.ts
 * This prevents issues with ESM/CommonJS compatibility in serverless environments
 * and provides defense-in-depth by sanitizing at display time.
 */

/**
 * Normalize and validate date
 */
function normalizeDate(dateStr: string | undefined): Date | undefined {
  if (!dateStr) return undefined

  try {
    const date = new Date(dateStr)

    // Check if date is valid
    if (isNaN(date.getTime())) {
      return undefined
    }

    return date
  } catch {
    return undefined
  }
}

/**
 * Parse RSS/Atom feed from URL
 */
export async function parseFeed(url: string): Promise<ParsedFeed> {
  try {
    const xml = await fetchFeedXml(url)

    const feed = extractFromXml(xml, {
      normalization: true,
      useISODateFormat: false,
      descriptionMaxLen: 500,
      getExtraEntryFields: (entry) => ({
        contentEncoded: entry['content:encoded'],
        // normalization strips HTML from the entry body — keep the raw markup
        // (RSS `description`, Atom `content`/`summary`) so image-led feeds
        // (comics) don't lose their <img> body.
        descriptionHtml:
          rawEntryText(entry.description) ||
          rawEntryText(entry.content) ||
          rawEntryText(entry.summary),
        mediaContent: entry['media:content'],
        mediaThumbnail: entry['media:thumbnail'],
        mediaGroup: entry['media:group'],
        // YouTube Atom feeds place the full video description inside media:group
        mediaDescription: rawEntryText(entry['media:group']?.['media:description']),
        enclosure: entry.enclosure,
        itunesImage: entry['itunes:image'],
        itunes: entry.itunes,
        author: entry.author || entry.creator || entry['dc:creator']
      })
    })

    // Feed-level fields can also arrive as `{'#text': …}` objects — Atom
    // `<subtitle type="text">` does (The Verge); feed-extractor normalizes
    // the title but not the description. D1 rejects object bindings.
    const title = rawEntryText(feed.title)
    if (!title) {
      throw new Error('Feed has no title')
    }
    const rawSiteUrl = rawEntryText(feed.link)
    const siteUrl = sanitizeHttpUrl(rawSiteUrl) || undefined

    // Extract domain for favicon
    const domain = extractDomain(siteUrl || url)
    const faviconUrl = `https://www.google.com/s2/favicons?domain=${domain}&sz=32`

    const items: ParsedArticle[] = await Promise.all(
      (feed.entries || []).map(async (item) => {
        // Extract content: full content, else the raw description HTML —
        // the normalized item.description is tag-stripped and truncated,
        // which loses a comic feed's <img> body entirely.
        const rawContent =
          (item as any).contentEncoded ||
          (item as any).descriptionHtml ||
          item.content ||
          item.description ||
          (item as any).mediaDescription
        const rawSummary = item.summary || item.description || (item as any).mediaDescription
        const safeItemUrl = sanitizeHttpUrl(item.link) || ''

        // Publisher HTML often carries root-/document-relative img/a URLs,
        // which break once rendered on reader.phareim.no's origin. Resolve
        // against the article's own link (falls back to the feed's site,
        // then the feed URL itself) before it's ever stored.
        const baseUrl = safeItemUrl || siteUrl || url
        const content = rawContent ? resolveContentUrls(rawContent, baseUrl) : rawContent

        return {
          guid: await generateGuid(item),
          title: item.title || 'Untitled',
          url: safeItemUrl,
          author: typeof (item as any).author === 'object' ? ((item as any).author?.name || JSON.stringify((item as any).author)) : (item as any).author,
          content, // Sanitization now done client-side
          summary: rawSummary ? rawSummary.substring(0, 500) : undefined,
          imageUrl: extractImageUrl(item, rawContent, baseUrl),
          publishedAt: normalizeDate(item.published)
        }
      })
    )

    // Per-feed rig: bespoke entry cleanup for feeds worth extra work
    // (server/utils/feedRigs/). Per-item fail-soft — a rig bug never
    // breaks the sync, the untouched item just flows through.
    const rig = rigForUrl(url) ?? rigForUrl(siteUrl)
    const riggedItems = rig?.entry
      ? items.map((item) => {
          try {
            return rig.entry!(item)
          } catch {
            return item
          }
        })
      : items

    return {
      title,
      description: rawEntryText(feed.description),
      siteUrl,
      faviconUrl,
      items: riggedItems
    }
  } catch (error: any) {
    // Provide user-friendly error messages. With our own fetch, network
    // errors carry the code on error.cause (undici) — check both.
    const code = error.code || error.cause?.code
    if (code === 'ENOTFOUND' || code === 'ECONNREFUSED') {
      throw new Error('Unable to reach feed URL. Please check the URL and try again.')
    }
    if (code === 'ETIMEDOUT' || error.name === 'TimeoutError') {
      throw new Error('Feed request timed out. The server may be slow or unreachable.')
    }
    if (error.message?.includes('Invalid XML')) {
      throw new Error('Invalid RSS/Atom feed format.')
    }

    throw new Error(`Failed to parse feed: ${error.message}`)
  }
}
