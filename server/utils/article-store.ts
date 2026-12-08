import { getD1 } from '~/server/utils/cloudflare'
import { storeArticleContent } from '~/server/utils/article-content'
import { lastRowId, rowsChanged } from '~/server/utils/d1Result'
import { normalizeUrl } from '~/server/utils/urlNormalize'
import { indexArticleFts, prepareFtsInsert } from '~/server/utils/searchIndex'
import { extractYouTubeVideoId, youtubeThumbnailUrl } from '~/utils/youtube'
import type { AlsoInSource, TasteReason } from '~/types'

type ArticleInsert = {
  guid: string
  title: string
  url: string
  author?: string | null
  content?: string | null
  summary?: string | null
  imageUrl?: string | null
  publishedAt?: Date | string | null
  source?: string | null
  // Insert already marked read — used for cross-source URL-dedup tombstones:
  // the guid gets recorded (so sync paging sees the item as known) but the
  // card never surfaces as unread.
  markRead?: boolean
  // Leave read_at NULL even when markRead is true (cross-source dedup folds
  // should not inflate explicit reading stats).
  preserveReadAtNull?: boolean
  // The feed body IS the article (set by per-feed rigs for link-blogs like
  // Daring Fireball, where the article URL points at the *linked* page and a
  // full-text fetch would overwrite the author's commentary with it). Inserts
  // with full_text_status='skipped' so the fetch never fires.
  fullTextComplete?: boolean
  // Optional personal taste metadata computed at insert time (migration 023).
  tasteScore?: number | null
  tasteReasons?: TasteReason[] | null
  // Optional cross-source dedup canonical pointer and secondary sources.
  canonicalArticleId?: number | null
  alsoIn?: AlsoInSource[] | null
}

/**
 * Which of these guids already exist in the feed? Used as a pre-check before
 * insert loops (feed sync re-sees the same ~100 items every run — inserting
 * them all with INSERT OR IGNORE cost ~15K no-op writes/day against D1
 * before 2026-09-04) and as the linked-sources stop condition (a page that
 * isn't entirely new means everything older is known). Chunked to stay
 * under D1's 100-bound-parameter cap.
 */
export const knownGuids = async (event: any, feedId: number, guids: string[]): Promise<Set<string>> => {
  const known = new Set<string>()
  if (!guids.length) return known
  const db = getD1(event)
  const CHUNK = 90
  for (let i = 0; i < guids.length; i += CHUNK) {
    const slice = guids.slice(i, i + CHUNK)
    const placeholders = slice.map(() => '?').join(',')
    const { results } = await db.prepare(
      `SELECT guid FROM "Article" WHERE feed_id = ? AND guid IN (${placeholders})`
    ).bind(feedId, ...slice).all()
    for (const r of results ?? []) known.add((r as any).guid)
  }
  return known
}

export const insertArticleWithContent = async (event: any, feedId: number, item: ArticleInsert) => {
  const db = getD1(event)
  const publishedAt = item.publishedAt
    ? (item.publishedAt instanceof Date ? item.publishedAt.toISOString() : item.publishedAt)
    : null

  const resolvedImageUrl =
    item.imageUrl ||
    (() => {
      const ytId = extractYouTubeVideoId(item.url)
      return ytId ? youtubeThumbnailUrl(ytId) : null
    })()

  const hasExtraMeta =
    item.tasteScore !== undefined ||
    item.tasteReasons !== undefined ||
    item.canonicalArticleId !== undefined ||
    item.alsoIn !== undefined

  const readAtValue = item.markRead && !item.preserveReadAtNull ? new Date().toISOString() : null
  const baseBinds = [
    feedId,
    item.guid,
    item.title,
    item.url,
    item.author || null,
    item.summary || null,
    resolvedImageUrl || null,
    publishedAt,
    item.source || null,
    normalizeUrl(item.url),
    item.markRead ? 1 : 0,
    readAtValue,
    item.fullTextComplete ? 'skipped' : 'pending',
  ]

  const insert = hasExtraMeta
    ? await db.prepare(
        `
        INSERT OR IGNORE INTO "Article" (
          feed_id,
          guid,
          title,
          url,
          author,
          summary,
          image_url,
          published_at,
          source,
          url_norm,
          is_read,
          read_at,
          full_text_status,
          taste_score,
          taste_reasons,
          canonical_article_id,
          also_in
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      ).bind(
        ...baseBinds,
        item.tasteScore ?? null,
        item.tasteReasons?.length ? JSON.stringify(item.tasteReasons) : null,
        item.canonicalArticleId ?? null,
        item.alsoIn?.length ? JSON.stringify(item.alsoIn) : null,
      ).run()
    : await db.prepare(
        `
        INSERT OR IGNORE INTO "Article" (
          feed_id,
          guid,
          title,
          url,
          author,
          summary,
          image_url,
          published_at,
          source,
          url_norm,
          is_read,
          read_at,
          full_text_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `
      ).bind(...baseBinds).run()

  const articleId = lastRowId(insert)
  if (!rowsChanged(insert) || !articleId) {
    return { inserted: false, id: null }
  }

  const contentKey = item.content
    ? await storeArticleContent(event, articleId, item.content)
    : null

  // Batch content_key update + brand-new FTS insert into a single D1 round-trip
  // (fall back safely if FTS fails so search indexing never sinks an insert).
  if (contentKey && !item.markRead) {
    try {
      await db.batch([
        db.prepare('UPDATE "Article" SET content_key = ? WHERE id = ?').bind(contentKey, articleId),
        prepareFtsInsert(db, {
          id: articleId,
          title: item.title,
          summary: item.summary,
          bodyHtml: item.content,
        }),
      ])
    } catch {
      await db.prepare('UPDATE "Article" SET content_key = ? WHERE id = ?').bind(contentKey, articleId).run()
      await indexArticleFts(
        event,
        { id: articleId, title: item.title, summary: item.summary, bodyHtml: item.content },
        { isNew: true },
      )
    }
  } else {
    if (contentKey) {
      await db.prepare('UPDATE "Article" SET content_key = ? WHERE id = ?').bind(contentKey, articleId).run()
    }
    if (!item.markRead) {
      await indexArticleFts(
        event,
        { id: articleId, title: item.title, summary: item.summary, bodyHtml: item.content },
        { isNew: true },
      )
    }
  }

  return { inserted: true, id: articleId }
}
