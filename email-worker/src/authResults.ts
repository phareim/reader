/**
 * Sender-authentication alignment check for the reader-email Worker
 * (docs/email-ingest.md, security layer 3).
 *
 * Cloudflare Email Routing stamps inbound mail with an
 * ARC-Authentication-Results / Authentication-Results header whose authserv-id
 * is `mx.cloudflare.net`, e.g.:
 *
 *   i=1; mx.cloudflare.net; dkim=pass header.d=gmail.com;
 *   spf=pass (mx.cloudflare.net: domain of x@gmail.com ...)
 *   smtp.mailfrom=gmail.com; dmarc=pass action=none header.from=gmail.com
 *
 * Security invariants:
 * - Only trust the topmost entry authored by `mx.cloudflare.net` (ignoring
 *   attacker-forged earlier ARC/Authentication-Results headers that
 *   Headers.get() concatenates with ", ").
 * - Require domain alignment on DMARC (`header.from`), DKIM (`header.d`/`i`),
 *   or SPF (`smtp.mailfrom`) against `senderDomain`.
 * - Fail closed (return false) when the header is missing or has no
 *   `mx.cloudflare.net` entry.
 */

/** Relaxed alignment: exact match or org-domain suffix (mail.gmail.com ~ gmail.com). */
function aligned(authDomain: string | undefined, senderDomain: string): boolean {
  if (!authDomain || !senderDomain) return false
  const a = authDomain.toLowerCase().replace(/\.$/, '')
  const s = senderDomain.toLowerCase().replace(/\.$/, '')
  return a === s || a.endsWith(`.${s}`) || s.endsWith(`.${a}`)
}

/**
 * Extract the topmost `mx.cloudflare.net` authentication-results segment.
 * Cloudflare prepends its own header, so when multiple headers are joined by
 * `Headers.get()` with `, `, the first segment starting with (optional `i=N; `)
 * `mx.cloudflare.net;` is the edge-stamped one.
 */
function extractCloudflareEntry(header: string): string | null {
  // Split concatenated headers on boundaries like ", i=2; ..." or ", mx..."
  const entries = header.split(/,\s*(?=(?:i=\d+\s*;\s*)?[a-z0-9.-]+\s*;)/i)
  for (const entry of entries) {
    const trimmed = entry.trim()
    if (/^(?:i=\d+\s*;\s*)?mx\.cloudflare\.net\b/i.test(trimmed)) {
      return trimmed.toLowerCase()
    }
  }
  return null
}

/**
 * True when Cloudflare's own Authentication-Results entry shows a pass aligned
 * with `senderDomain`: DMARC pass with aligned `header.from`, or an SPF/DKIM
 * pass whose domain aligns. Fails closed when missing or unauthenticated.
 */
export function senderAuthOk(header: string | null | undefined, senderDomain: string): boolean {
  if (!header || !header.trim() || !senderDomain) return false
  const h = extractCloudflareEntry(header)
  if (!h) return false

  const dmarcDomains = [...h.matchAll(/dmarc=pass[^;]*?header\.from=@?([a-z0-9.-]+)/g)].map((m) => m[1])
  if (dmarcDomains.some((d) => aligned(d, senderDomain))) return true

  const dkimDomains = [...h.matchAll(/dkim=pass[^;]*?header\.[di]=@?([a-z0-9.-]+)/g)].map((m) => m[1])
  if (dkimDomains.some((d) => aligned(d, senderDomain))) return true

  const spfDomains = [...h.matchAll(/spf=pass[^;]*?smtp\.mailfrom=(?:[^@\s;]*@)?([a-z0-9.-]+)/g)].map((m) => m[1])
  if (spfDomains.some((d) => aligned(d, senderDomain))) return true

  return false
}
