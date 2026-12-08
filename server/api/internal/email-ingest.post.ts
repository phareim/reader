import { z } from 'zod'
import { getD1 } from '~/server/utils/cloudflare'
import { requireBearerSecret } from '~/server/utils/auth'
import { resolveFoundFeed } from '~/server/utils/foundFeed'
import { insertArticleWithContent } from '~/server/utils/article-store'
import {
  stripForwardPrefixes,
  firstHttpLink,
  viewInBrowserLink,
  emailGuid,
  ingestAccountEmail,
  inferNewsletterAuthor,
} from '~/server/utils/emailIngest'
import { applyEmailRig } from '~/server/utils/emailRigs'
import { cleanEmailHtml, stripTextForwardHeader } from '~/server/utils/emailClean'
import { looksLikePlainText, paragraphize } from '~/utils/paragraphize'
import { normalizeUrl } from '~/server/utils/urlNormalize'
import { findCrossSourceMatch, recordAlsoInOnCanonical } from '~/server/utils/dedupe'
import { loadTasteProfile, rescoreUnreadArticles, scoreOneArticleSync } from '~/server/utils/tasteProfile'

/**
 * POST /api/internal/email-ingest — the Reader side of the
 * reader@phareim.no forward-to-save flow (docs/email-ingest.md). Called by
 * the standalone `reader-email` Worker (email-worker/) with a dedicated
 * Bearer key after it has verified sender authentication.
 *
 * The sender's address IS the account lookup: mail forwarded from a
 * registered User.email lands as an unread card in that user's Found feed
 * (source='email', guid from the Message-ID so double-forwards are no-ops).
 * Unknown sender → 403 (the email Worker turns that into an SMTP bounce);
 * over the daily cap → 429 (likewise — a runaway auto-forward rule, not a
 * human, is the realistic offender).
 */
const DAILY_CAP = 20

const emailIngestSchema = z.object({
  senderEmail: z.string().email(),
  fromName: z.string().max(200).optional(),
  fromAddress: z.string().max(320).optional(),
  listId: z.string().max(300).optional(),
  messageId: z.string().min(1).max(1000),
  subject: z.string().max(1500).optional(),
  author: z.string().max(200).optional(),
  html: z.string().optional(),
  text: z.string().optional(),
  receivedAt: z.string().optional()
})

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event)
  await requireBearerSecret(event, config.emailIngestKey)

  const body = await readBody(event)
  const validation = emailIngestSchema.safeParse(body)
  if (!validation.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid request body',
      data: validation.error.issues
    })
  }
  const { senderEmail, fromName, fromAddress, listId, messageId, subject, author, html, text, receivedAt } = validation.data

  const accountEmail = ingestAccountEmail(senderEmail, subject)

  try {
    const db = getD1(event)

    let user = await db.prepare(
      'SELECT id FROM "User" WHERE email = ? COLLATE NOCASE'
    ).bind(accountEmail).first<{ id: string }>()
    // Unknown-but-authenticated senders (the Worker already enforced
    // SPF/DKIM alignment) land in the default account, so newsletters can
    // be subscribed directly with reader@phareim.no instead of forwarded.
    if (!user && config.emailDefaultAccount) {
      user = await db.prepare(
        'SELECT id FROM "User" WHERE email = ? COLLATE NOCASE'
      ).bind(config.emailDefaultAccount).first<{ id: string }>()
    }
    if (!user) {
      throw createError({ statusCode: 403, statusMessage: 'Sender is not a registered account' })
    }

    const feedId = await resolveFoundFeed(event, user.id)

    const recent = await db.prepare(
      `
      SELECT COUNT(*) AS n
      FROM "Article"
      WHERE feed_id = ? AND source = 'email'
        AND created_at > datetime('now', '-1 day')
      `
    ).bind(feedId).first<{ n: number }>()
    if (Number(recent?.n ?? 0) >= DAILY_CAP) {
      throw createError({ statusCode: 429, statusMessage: 'Daily email limit reached' })
    }

    // A recognized newsletter gets its rig's cleanup first (unwrapped
    // tracking links, honest card URL, canonical author — pure string
    // work, server/utils/emailRigs/); the rigged body then runs through
    // the generic email cleaner (forward-block removal + author recovery,
    // hidden-preheader capture as summary, tracking-pixel strip,
    // layout-table flattening, nav-row removal —
    // server/utils/emailClean.ts) so the stored body is prose-shaped.
    // Both fail soft. A text-only mail sheds its forward header and gets
    // the same paragraphizer treatment legacy plain-text bodies do.
    // Display-time DOMPurify in the reader remains the sanitization
    // boundary, as for every article body.
    const rigged = applyEmailRig(html)
    const riggedHtml = rigged.html ?? html
    const cleaned = riggedHtml?.trim() ? cleanEmailHtml(riggedHtml) : null
    const cleanText = text?.trim() ? stripTextForwardHeader(text) : undefined
    const content = cleaned
      ? cleaned.html
      : cleanText?.trim()
        ? (looksLikePlainText(cleanText) ? paragraphize(cleanText) : cleanText)
        : undefined

    const guid = emailGuid(messageId)
    const title = stripForwardPrefixes(subject)
    const resolvedUrl =
      rigged.url ||
      viewInBrowserLink(riggedHtml) ||
      firstHttpLink(cleaned?.html ?? riggedHtml, cleanText ?? text) ||
      'https://reader.phareim.no/'
    const resolvedAuthor =
      inferNewsletterAuthor({
        author,
        rigAuthor: rigged.author,
        cleanedAuthor: cleaned?.author,
        fromName,
        fromAddress,
        senderEmail,
        accountEmail: config.emailDefaultAccount || accountEmail,
        listId,
        subject,
      }) || undefined
    const resolvedSummary =
      cleaned?.preheader ||
      (cleanText ? cleanText.replace(/\s+/g, ' ').trim().slice(0, 280) : undefined)
    const publishedAt = receivedAt || new Date().toISOString()

    // Cross-source dedup (e.g. a Substack essay arriving via both RSS and email).
    // Ignores the fallback reader.phareim.no/ filler URL automatically.
    const urlNorm = normalizeUrl(resolvedUrl)
    const cross = await findCrossSourceMatch(event, {
      userId: user.id,
      incomingFeedId: feedId,
      urlNorm,
      title,
      publishedAt,
    }).catch(() => null)

    const profile = !cross ? await loadTasteProfile(event, user.id) : null
    const scored = scoreOneArticleSync(profile, {
      feedId,
      feedTitle: 'Found',
      feedKind: 'found',
      title,
      summary: resolvedSummary,
      author: resolvedAuthor,
      url: resolvedUrl,
      source: 'email',
    })

    const insert = await insertArticleWithContent(event, feedId, {
      guid,
      title,
      url: resolvedUrl,
      author: resolvedAuthor,
      content: cross ? undefined : content,
      summary: resolvedSummary,
      imageUrl: cleaned?.imageUrl || undefined,
      publishedAt,
      source: 'email',
      markRead: Boolean(cross),
      preserveReadAtNull: Boolean(cross),
      canonicalArticleId: cross?.id,
      tasteScore: scored?.score,
      tasteReasons: scored?.reasons,
    })

    if (insert.inserted && cross && insert.id) {
      await recordAlsoInOnCanonical(event, cross.id, cross.alsoIn, {
        articleId: insert.id,
        feedId,
        feedTitle: resolvedAuthor ? `${resolvedAuthor} (Newsletter)` : 'Newsletter',
        source: 'email',
        url: resolvedUrl,
      }).catch(() => {})
      if (!cross.isRead) {
        const p = await loadTasteProfile(event, user.id)
        if (p) {
          await rescoreUnreadArticles(event, user.id, p, { articleIds: [cross.id] }).catch(() => {})
        }
      }
    }

    let articleId = insert.id
    if (!insert.inserted) {
      const existing = await db.prepare(
        'SELECT id FROM "Article" WHERE feed_id = ? AND guid = ?'
      ).bind(feedId, guid).first<{ id: number }>()
      articleId = existing?.id ?? null
    }

    return {
      success: true,
      ingested: insert.inserted,
      existing: !insert.inserted,
      article: { id: articleId, feedId }
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('Error ingesting email:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to ingest email',
      message: error.message
    })
  }
})
