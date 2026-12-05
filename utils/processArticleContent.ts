import DOMPurify from 'isomorphic-dompurify'
import { looksLikePlainText, paragraphize } from '~/utils/paragraphize'
import { cleanArticleDom } from '~/utils/cleanArticleContent'
import { proxyContentImages } from '~/utils/imageProxy'

/**
 * Process article HTML content: sanitize via DOMPurify (returning a DOM body
 * directly to avoid a redundant parse/serialize cycle), run deterministic junk
 * cleanup, route images through the resizing proxy, and force external links
 * to open in a new tab safely.
 */
export function processArticleContent(
  content: string | null | undefined,
  opts: { title?: string } = {}
): string | null {
  if (!content) return null

  if (looksLikePlainText(content)) {
    content = paragraphize(content)
  }

  // RETURN_DOM gives us the sanitized <body> element directly — zero extra
  // HTML parse between DOMPurify and DOM cleanup/image-proxying.
  const body = DOMPurify.sanitize(content, {
    RETURN_DOM: true,
    ALLOWED_TAGS: [
      'p', 'br', 'strong', 'em', 'u', 'b', 'i', 's', 'sup', 'sub', 'a',
      'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'hr',
      'blockquote', 'code', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'img', 'figure', 'figcaption',
      // Self-hosted playback only (X video, mainly — see server/utils/xRender.ts
      // and scripts/sleeper-articles-sync.mjs). Deliberately NOT <iframe>.
      'video', 'source',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'caption',
      'div', 'span'
    ],
    ALLOWED_ATTR: [
      'href', 'src', 'alt', 'title', 'class', 'srcset', 'sizes', 'loading',
      'controls', 'poster', 'playsinline', 'preload', 'muted', 'type'
    ]
  }) as unknown as HTMLElement

  cleanArticleDom(body, { title: opts.title })
  proxyContentImages(body)

  const links = body.querySelectorAll('a')
  links.forEach(link => {
    link.setAttribute('target', '_blank')
    link.setAttribute('rel', 'noopener noreferrer')
  })

  return body.innerHTML
}

export function hasArticleContent(content: string | null | undefined): boolean {
  return !!(content && content.trim().length > 0)
}
