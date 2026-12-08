import type { EmailRig } from './types'
import { unwrapSubstack, unwrapHrefs, stripTrackingPixels } from './unwrap'

/**
 * Substack newsletter rig (`*.substack.com`, `open.substack.com`,
 * `email.mg*.substack.com`).
 *
 * Picks the canonical post URL (`https://<pub>.substack.com/p/<slug>` or
 * custom-domain `/p/<slug>`) so emailed Substack issues dedupe cleanly
 * against RSS subscriptions and bookmarks, strips tracking query params,
 * and drops Substack's chrome badges/pixels.
 */
const SUBSTACK_POST_RE = /^https?:\/\/[^/]+\/p\/[a-z0-9][a-z0-9-]{2,}(?:\/|$|\?)/i
const NON_POST_SUBSTACK_RE = /\/(?:subscribe|unsubscribe|account|settings|app-link|comments|action\/disable_email)\b/i

export const substackRig: EmailRig = {
  id: 'substack',
  hosts: ['substack.com', 'open.substack.com', 'substackcdn.com'],

  pickUrl(html) {
    const unwrapped = unwrapHrefs(html, unwrapSubstack)
    const links = [...unwrapped.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)].map((m) =>
      m[1].replace(/&amp;/g, '&'),
    )
    const post = links.find((u) => SUBSTACK_POST_RE.test(u) && !NON_POST_SUBSTACK_RE.test(u))
    return post ?? null
  },

  body(html) {
    return stripTrackingPixels(unwrapHrefs(html, unwrapSubstack))
  },
}
