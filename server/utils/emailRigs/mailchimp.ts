import type { EmailRig } from './types'
import { unwrapMailchimp, unwrapHrefs, stripTrackingPixels } from './unwrap'
import { viewInBrowserLink } from '~/server/utils/emailIngest'

/**
 * Mailchimp newsletter rig (Benedict's Newsletter, Software Lead Weekly,
 * and other `list-manage.com` / `mailchi.mp` / `click.mailchimp.com` senders).
 *
 * Unwraps base64 `click.mailchimp.com/track/click` redirects, prefers the
 * canonical web/archive link (`mailchi.mp` / `campaign-archive.com` / "View
 * this email in your browser") over tracking or unsubscribe links, and trims
 * tracking pixels.
 */
const WEB_ARCHIVE_RE = /^https?:\/\/(?:mailchi\.mp|[^/]*\.campaign-archive\.com)\//i
const NON_CONTENT_RE = /\/(?:unsubscribe|profile|preferences|vcard|forward)\b|mailchimp\.com\/monkey-rewards/i

export const mailchimpRig: EmailRig = {
  id: 'mailchimp',
  hosts: ['list-manage.com', 'click.mailchimp.com', 'mailchi.mp', 'campaign-archive.com'],

  pickUrl(html) {
    const unwrapped = unwrapHrefs(html, unwrapMailchimp)
    const viewOnline = viewInBrowserLink(unwrapped)
    if (viewOnline && !NON_CONTENT_RE.test(viewOnline)) return viewOnline

    const links = [...unwrapped.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)].map((m) =>
      m[1].replace(/&amp;/g, '&'),
    )
    const archive = links.find((u) => WEB_ARCHIVE_RE.test(u) && !NON_CONTENT_RE.test(u))
    if (archive) return archive

    // Prefer the first real non-Mailchimp editorial link over a list-manage tracker
    return (
      links.find(
        (u) =>
          !NON_CONTENT_RE.test(u) &&
          !/list-manage\.com|click\.mailchimp\.com|mailchimp\.com/i.test(u),
      ) ?? null
    )
  },

  body(html) {
    return stripTrackingPixels(unwrapHrefs(html, unwrapMailchimp))
  },
}
