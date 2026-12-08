import type { EmailRig } from './types'
import { unwrapQueryRedirect, unwrapHrefs, stripTrackingPixels } from './unwrap'
import { viewInBrowserLink } from '~/server/utils/emailIngest'

/**
 * Beehiiv newsletter rig (`*.beehiiv.com`, `mail.beehiiv.com`,
 * `link.mail.beehiiv.com`).
 *
 * Unwraps click-tracker query redirects, picks the canonical "Read Online" /
 * `/p/<slug>` post URL, and strips tracking pixels.
 */
const BEEHIIV_POST_RE = /^https?:\/\/[^/]+\/p\/[a-z0-9][a-z0-9-]{2,}/i
const SKIP_RE = /\/(?:unsubscribe|upgrade|subscribe|preferences)\b|beehiiv\.com\/?\?/i

export const beehiivRig: EmailRig = {
  id: 'beehiiv',
  hosts: ['beehiiv.com', 'mail.beehiiv.com', 'link.mail.beehiiv.com'],

  pickUrl(html) {
    const unwrapped = unwrapHrefs(html, unwrapQueryRedirect)
    const viewOnline = viewInBrowserLink(unwrapped)
    if (viewOnline && !SKIP_RE.test(viewOnline)) return viewOnline

    const links = [...unwrapped.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)].map((m) =>
      m[1].replace(/&amp;/g, '&'),
    )
    return links.find((u) => BEEHIIV_POST_RE.test(u) && !SKIP_RE.test(u)) ?? null
  },

  body(html) {
    return stripTrackingPixels(unwrapHrefs(html, unwrapQueryRedirect))
  },
}
