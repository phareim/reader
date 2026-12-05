import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom/worker'
import { paragraphize } from '~/utils/paragraphize'
import { resolveContentUrls } from './resolveContentUrls'

/**
 * Readability-based article extraction. Pure (no D1/R2/h3 imports) so it
 * can be unit-tested directly. Returns rich HTML; the client sanitizes at
 * display time (utils/processArticleContent.ts).
 */

export type ExtractedContent = { html: string; source: 'readability' | 'fallback' }

const MIN_TEXT_CHARS = 200

export function extractReadableContent(html: string, articleUrl: string): ExtractedContent | null {
  return extractReadableAndLeadImage(html, articleUrl).extracted
}

/**
 * Single-pass linkedom parse: extracts both the page's head og:image /
 * twitter:image (before Readability mutates the DOM) and the readable body.
 * Cuts Worker CPU in half vs calling extractReadableContent + extractLeadImage.
 */
export function extractReadableAndLeadImage(
  html: string,
  articleUrl: string
): { extracted: ExtractedContent | null; leadImage: string | null } {
  let metaImage: string | null = null
  let readable: string | null = null

  try {
    const { document } = parseHTML(injectBase(html, articleUrl))
    for (const selector of LEAD_IMAGE_META_SELECTORS) {
      const content = document.querySelector(selector)?.getAttribute('content')?.trim()
      const resolved = httpUrl(content, articleUrl)
      if (resolved) {
        metaImage = resolved
        break
      }
    }

    for (const img of document.querySelectorAll('img[data-src], img[data-srcset]')) {
      const src = img.getAttribute('src') || ''
      const dataSrc = img.getAttribute('data-src')
      if (dataSrc && !/^https?:\/\//i.test(src)) img.setAttribute('src', dataSrc)
      const dataSrcset = img.getAttribute('data-srcset')
      if (dataSrcset && !img.getAttribute('srcset')) img.setAttribute('srcset', dataSrcset)
    }

    const article = new Readability(document as unknown as Document).parse()
    if (article?.content && (article.textContent || '').trim().length >= MIN_TEXT_CHARS) {
      readable = resolveContentUrls(article.content, articleUrl)
    }
  } catch {
    // Fall through to plain-text fallback below.
  }

  let extracted: ExtractedContent | null = readable ? { html: readable, source: 'readability' } : null
  if (!extracted) {
    const plain = extractPlainText(html)
    if (plain.length >= MIN_TEXT_CHARS) {
      extracted = { html: paragraphize(plain), source: 'fallback' }
    }
  }

  let leadImage = metaImage
  if (!leadImage && extracted?.html) {
    const imgMatch = extracted.html.match(/<img[^>]+src=["']([^"']+)["']/i)
    leadImage = httpUrl(imgMatch?.[1], articleUrl)
  }

  return { extracted, leadImage }
}

/**
 * Decide whether a fetched extraction should replace the stored body.
 * Guards the failure modes where extraction "succeeds" on the wrong thing:
 * Readability latching onto page chrome (xkcd's footer instead of the comic)
 * or the plain-text fallback scraping a JS app shell (x.com). Conservative —
 * when in doubt the stored body wins, since the original RSS/collector HTML
 * is destroyed the moment we overwrite it.
 */
export function acceptExtraction(
  extractedHtml: string,
  existingHtml: string | null | undefined,
  leadImage: string | null
): boolean {
  const extractedVisible = visibleLength(extractedHtml)

  // Still under the reader's thin bar after a "full" fetch, and missing the
  // page's own lead image — we extracted the wrong part of the page.
  if (extractedVisible < STILL_THIN_CHARS && leadImage && !extractedHtml.includes(leadImage)) {
    return false
  }

  if (existingHtml && existingHtml.trim()) {
    // Never trade an image-bearing body for an imageless one (comics, posts
    // with media): the picture IS the content.
    if (/<img\b/i.test(existingHtml) && !/<img\b/i.test(extractedHtml)) return false
    // We fetch to get MORE text; ending up with less means extraction failed.
    if (extractedVisible < visibleLength(existingHtml)) return false
  }

  return true
}

// Mirrors the reader's THIN_CHARS gate (pages/article/[id].vue).
const STILL_THIN_CHARS = 1200

function visibleLength(html: string): number {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().length
}

const LEAD_IMAGE_META_SELECTORS = [
  'meta[property="og:image:secure_url"]',
  'meta[property="og:image"]',
  'meta[name="og:image"]',
  'meta[name="twitter:image"]',
  'meta[property="twitter:image"]',
  'meta[name="twitter:image:src"]'
]

/**
 * Pick a lead image for the article: the publisher's og:image / twitter:image
 * from the page head, else the first <img> in the extracted content (whose
 * URLs are already absolute). Returns null when nothing usable is found.
 */
export function extractLeadImage(pageHtml: string, articleUrl: string, contentHtml?: string): string | null {
  try {
    const { document } = parseHTML(pageHtml)
    for (const selector of LEAD_IMAGE_META_SELECTORS) {
      const content = document.querySelector(selector)?.getAttribute('content')?.trim()
      const resolved = httpUrl(content, articleUrl)
      if (resolved) return resolved
    }
  } catch {
    // fall through to the content image
  }

  if (contentHtml) {
    const imgMatch = contentHtml.match(/<img[^>]+src=["']([^"']+)["']/i)
    const resolved = httpUrl(imgMatch?.[1], articleUrl)
    if (resolved) return resolved
  }

  return null
}

function httpUrl(value: string | null | undefined, base: string): string | null {
  if (!value) return null
  try {
    const url = new URL(value, base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/**
 * linkedom resolves baseURI from a <base> tag (or falls back to the global
 * location, which is wrong/absent outside a browser). Injecting the article
 * URL as <base> makes Readability resolve relative URIs correctly.
 */
function injectBase(html: string, articleUrl: string): string {
  const baseTag = `<base href="${articleUrl.replace(/"/g, '&quot;')}">`
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (match) => match + baseTag)
  }
  return baseTag + html
}

function extractWithReadability(html: string, articleUrl: string): string | null {
  try {
    // Readability mutates the document, so parse fresh per call.
    const { document } = parseHTML(injectBase(html, articleUrl))

    // Promote lazy-loaded images so Readability keeps them.
    for (const img of document.querySelectorAll('img[data-src], img[data-srcset]')) {
      const src = img.getAttribute('src') || ''
      const dataSrc = img.getAttribute('data-src')
      if (dataSrc && !/^https?:\/\//i.test(src)) img.setAttribute('src', dataSrc)
      const dataSrcset = img.getAttribute('data-srcset')
      if (dataSrcset && !img.getAttribute('srcset')) img.setAttribute('srcset', dataSrcset)
    }

    const article = new Readability(document as unknown as Document).parse()
    if (!article?.content) return null

    const textLength = (article.textContent || '').trim().length
    if (textLength < MIN_TEXT_CHARS) return null

    return resolveContentUrls(article.content, articleUrl)
  } catch {
    return null
  }
}

/**
 * The pre-Readability regex pipeline, kept as a fallback for pages
 * Readability can't parse. Returns decoded plain text.
 */
export function extractPlainText(html: string): string {
  // Remove script, style, nav, footer, aside, header tags and their contents
  let cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '')
    .replace(/<footer[\s\S]*?<\/footer>/gi, '')
    .replace(/<aside[\s\S]*?<\/aside>/gi, '')
    .replace(/<header[\s\S]*?<\/header>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<form[\s\S]*?<\/form>/gi, '')

  // Try to extract <article> content first
  const articleMatch = cleaned.match(/<article[\s\S]*?>([\s\S]*?)<\/article>/i)
  if (articleMatch) {
    cleaned = articleMatch[1]
  } else {
    // Fall back to <main> content
    const mainMatch = cleaned.match(/<main[\s\S]*?>([\s\S]*?)<\/main>/i)
    if (mainMatch) {
      cleaned = mainMatch[1]
    } else {
      // Fall back to body
      const bodyMatch = cleaned.match(/<body[\s\S]*?>([\s\S]*?)<\/body>/i)
      if (bodyMatch) {
        cleaned = bodyMatch[1]
      }
    }
  }

  // Keep paragraph and heading content, strip remaining tags
  // First, preserve paragraph breaks
  cleaned = cleaned
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<\/li>/gi, '\n')

  // Strip all remaining HTML tags
  cleaned = cleaned.replace(/<[^>]+>/g, '')

  // Decode common HTML entities
  cleaned = cleaned
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, '/')

  // Clean up whitespace
  cleaned = cleaned
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n/g, '\n\n')
    .trim()

  return cleaned
}
