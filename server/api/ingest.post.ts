/**
 * POST /api/ingest
 *
 * Generic ingestion seam for the "Found" feed — a push-only bucket for
 * bookmarks/saves collected from social sources. A Sleeper-side collector
 * (X bookmarks first; Reddit/… later) normalizes each item into
 * the shape below and POSTs it here with an MCP token.
 *
 * The Reader stays source-agnostic: every source reuses this one endpoint and
 * differs only by `source` + `externalId`. Items land UNREAD and are neither
 * auto-saved nor marked read, so they flow into the deck like any article.
 * Idempotent via guid = `${source}:${externalId}` + UNIQUE(feed_id, guid).
 *
 * `replace: true` rebuilds an existing card in place instead of skipping it:
 * the row's metadata and R2 body are overwritten and the card returns to
 * unread (rebuilt content deserves another look). The ai-digest collector
 * uses this to regenerate a day's digest under the same guid.
 */

import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { z } from 'zod'
import { insertArticleWithContent } from '~/server/utils/article-store'
import { storeArticleContent, fetchArticleContent } from '~/server/utils/article-content'
import { normalizeUrl } from '~/server/utils/urlNormalize'
import { indexArticleFts } from '~/server/utils/searchIndex'
import { resolveFoundFeed } from '~/server/utils/foundFeed'
import { isHttpUrl } from '~/server/utils/safeUrl'
import { findCrossSourceMatch, recordAlsoInOnCanonical } from '~/server/utils/dedupe'
import { loadTasteProfile, rescoreUnreadArticles, scoreOneArticleSync } from '~/server/utils/tasteProfile'

const httpUrlSchema = z.string().url().refine(isHttpUrl, 'URL must use http:// or https://')

const ingestSchema = z.object({
  source: z.string().min(1).max(40),
  externalId: z.string().min(1).max(200),
  url: httpUrlSchema,
  title: z.string().min(1).max(500),
  author: z.string().max(200).optional(),
  content: z.string().optional(),
  summary: z.string().max(2000).optional(),
  imageUrl: httpUrlSchema.optional(),
  publishedAt: z.string().optional(),
  replace: z.boolean().optional()
})

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)

  const body = await readBody(event)
  const validation = ingestSchema.safeParse(body)
  if (!validation.success) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid request body',
      data: validation.error.issues
    })
  }

  const { source, externalId, url, title, author, content, summary, imageUrl, publishedAt, replace } =
    validation.data

  try {
    const db = getD1(event)

    // Resolve (or lazily create) this user's single Found feed.
    const feedId = await resolveFoundFeed(event, user.id)

    const guid = `${source}:${externalId}`
    const existing = await db.prepare(
      `SELECT id, content_key FROM "Article" WHERE feed_id = ? AND guid = ?`
    ).bind(feedId, guid).first<{ id: number; content_key: string | null }>()

    if (existing?.id) {
      if (replace) {
        const contentKey = content
          ? await storeArticleContent(event, existing.id, content)
          : null
        await db.prepare(
          `
          UPDATE "Article"
          SET title = ?, url = ?, author = ?, summary = ?, image_url = ?,
              published_at = COALESCE(?, published_at),
              content_key = COALESCE(?, content_key),
              url_norm = ?,
              is_read = 0, read_at = NULL, read_progress = 0
          WHERE id = ?
          `
        ).bind(
          title, url, author || null, summary || null, imageUrl || null,
          publishedAt || null, contentKey, normalizeUrl(url), existing.id
        ).run()
        // A replace without `content` keeps the stored body (COALESCE above),
        // so index that body rather than an empty one. The index is
        // best-effort: when the stored body cannot be read, the card is still
        // replaced and its index row stays as it was.
        let bodyHtml: string | null | undefined = content
        let bodyKnown = true
        if (!content) {
          try {
            bodyHtml = await fetchArticleContent(event, existing.content_key)
          } catch (err: any) {
            bodyKnown = false
            console.error(`FTS reindex skipped for article ${existing.id}:`, err.message)
          }
        }
        if (bodyKnown) {
          await indexArticleFts(event, { id: existing.id, title, summary, bodyHtml })
        }
        return {
          success: true,
          ingested: false,
          existing: true,
          replaced: true,
          article: { id: existing.id, url, feedId }
        }
      }

      return {
        success: true,
        ingested: false,
        existing: true,
        article: { id: existing.id, url, feedId }
      }
    }

    // Cross-source dedup: the same page already sits in Found under another
    // source's guid (an X post arriving both as x-bookmark and via the
    // sleeper-articles mirror, say). Insert a read tombstone rather than a
    // second visible card — recording the guid keeps collectors' "stop once
    // a page isn't all-new" paging honest.
    const urlNorm = normalizeUrl(url)
    const dup = urlNorm
      ? await db.prepare(
          `SELECT id, source FROM "Article" WHERE feed_id = ? AND url_norm = ? LIMIT 1`
        ).bind(feedId, urlNorm).first<{ id: number; source: string | null }>()
      : null

    const cross = !dup
      ? await findCrossSourceMatch(event, {
          userId: user.id,
          incomingFeedId: feedId,
          urlNorm,
          title,
          publishedAt: publishedAt || null,
        }).catch(() => null)
      : null

    const profile = !dup && !cross ? await loadTasteProfile(event, user.id) : null
    const scored = scoreOneArticleSync(profile, {
      feedId,
      feedTitle: 'Found',
      feedKind: 'found',
      title,
      summary,
      author,
      url,
      source,
    })

    const isDup = Boolean(dup || cross)
    const insert = await insertArticleWithContent(event, feedId, {
      guid,
      title,
      url,
      author,
      content: isDup ? undefined : content,
      summary,
      imageUrl,
      publishedAt: publishedAt || null,
      source,
      markRead: isDup,
      preserveReadAtNull: Boolean(cross && !dup),
      canonicalArticleId: cross?.id,
      tasteScore: scored?.score,
      tasteReasons: scored?.reasons,
    })

    if (insert.inserted && dup) {
      return {
        success: true,
        ingested: true,
        existing: false,
        duplicateUrl: true,
        duplicateOf: dup.source,
        article: { id: insert.id, url, feedId }
      }
    }

    if (insert.inserted && cross) {
      if (insert.id) {
        await recordAlsoInOnCanonical(event, cross.id, cross.alsoIn, {
          articleId: insert.id,
          feedId,
          feedTitle: 'Found',
          source,
          url,
        }).catch(() => {})
        if (!cross.isRead) {
          const p = await loadTasteProfile(event, user.id)
          if (p) {
            await rescoreUnreadArticles(event, user.id, p, { articleIds: [cross.id] }).catch(() => {})
          }
        }
      }
      return {
        success: true,
        ingested: true,
        existing: false,
        duplicateUrl: true,
        duplicateOf: cross.feedTitle || cross.source,
        article: { id: insert.id, url, feedId }
      }
    }

    if (!insert.inserted) {
      const raced = await db.prepare(
        `SELECT id FROM "Article" WHERE feed_id = ? AND guid = ?`
      ).bind(feedId, guid).first<{ id: number }>()
      return {
        success: true,
        ingested: false,
        existing: true,
        article: { id: raced?.id ?? null, url, feedId }
      }
    }

    return {
      success: true,
      ingested: true,
      existing: false,
      article: { id: insert.id, url, feedId }
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('Error ingesting Found item:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to ingest item',
      message: error.message
    })
  }
})
