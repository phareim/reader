import { getD1 } from '~/server/utils/cloudflare'
import { parseFeed } from '~/server/utils/feedParser'
import { insertArticleWithContent, knownGuids } from '~/server/utils/article-store'
import { normalizeUrl } from '~/server/utils/urlNormalize'
import { findUserCrossFeedMatchesBatch, recordAlsoInOnCanonical } from '~/server/utils/dedupe'
import { loadTasteProfile, rescoreUnreadArticles, scoreOneArticleSync } from '~/server/utils/tasteProfile'

export interface SyncResult {
  feedId: number
  feedTitle: string
  success: boolean
  newArticles?: number
  error?: string
}

interface FeedInfo {
  id: number
  url: string
  title: string
  user_id: string
}

/**
 * Sync a single feed: parse, update metadata, insert new articles, track errors.
 */
export async function syncSingleFeed(event: any, feed: FeedInfo): Promise<SyncResult> {
  const db = getD1(event)
  try {
    const parsedFeed = await parseFeed(feed.url)

    await db.prepare(
      `
      UPDATE "Feed"
      SET title = ?,
          description = ?,
          site_url = ?,
          favicon_url = ?,
          last_fetched_at = ?,
          last_error = NULL,
          error_count = 0,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND user_id = ?
      `
    ).bind(
      parsedFeed.title,
      parsedFeed.description || null,
      parsedFeed.siteUrl || null,
      parsedFeed.faviconUrl || null,
      new Date().toISOString(),
      feed.id,
      feed.user_id
    ).run()

    const maxArticles = Number(process.env.MAX_ARTICLES_PER_FEED) || 100
    const seen = parsedFeed.items.slice(0, maxArticles)
    // One SELECT per feed instead of one INSERT OR IGNORE per item: a feed
    // re-serves the same items every fetch, so ~98% of inserts were no-ops
    // (and each no-op still counted as a D1 write). INSERT OR IGNORE stays as
    // the race guard for the few that pass the check.
    const known = await knownGuids(event, feed.id, seen.map((item) => item.guid))
    const articlesToAdd = seen.filter((item) => !known.has(item.guid))

    let articlesAdded = 0
    if (articlesToAdd.length > 0) {
      const [profile, feedTagRes, crossMatches] = await Promise.all([
        loadTasteProfile(event, feed.user_id),
        db.prepare(
          'SELECT t.name FROM "FeedTag" ft JOIN "Tag" t ON t.id = ft.tag_id WHERE ft.feed_id = ? AND t.user_id = ?',
        ).bind(feed.id, feed.user_id).all().catch(() => ({ results: [] })),
        findUserCrossFeedMatchesBatch(
          event,
          feed.user_id,
          feed.id,
          articlesToAdd.map((item) => normalizeUrl(item.url)),
        ).catch(() => new Map()),
      ])

      const feedTags = ((feedTagRes.results || []) as Array<{ name: string }>).map((r) => String(r.name))
      const updatedCanonicals: number[] = []

      for (const item of articlesToAdd) {
        const urlNorm = normalizeUrl(item.url)
        const cross = urlNorm ? crossMatches.get(urlNorm) : undefined
        const scored = cross
          ? null
          : scoreOneArticleSync(profile, {
              feedId: feed.id,
              feedTitle: parsedFeed.title || feed.title,
              feedKind: 'rss',
              title: item.title,
              summary: item.summary,
              author: item.author,
              url: item.url,
              tags: feedTags,
            })

        const result = await insertArticleWithContent(event, feed.id, {
          guid: item.guid,
          title: item.title,
          url: item.url,
          author: item.author,
          content: cross ? undefined : item.content,
          summary: item.summary,
          imageUrl: item.imageUrl,
          publishedAt: item.publishedAt,
          fullTextComplete: item.fullTextComplete,
          markRead: Boolean(cross),
          preserveReadAtNull: Boolean(cross),
          canonicalArticleId: cross?.id,
          tasteScore: scored?.score,
          tasteReasons: scored?.reasons,
        })
        if (result.inserted) {
          if (cross && result.id) {
            cross.alsoIn = await recordAlsoInOnCanonical(event, cross.id, cross.alsoIn, {
              articleId: result.id,
              feedId: feed.id,
              feedTitle: parsedFeed.title || feed.title,
              source: null,
              url: item.url,
            })
            if (!cross.isRead) updatedCanonicals.push(cross.id)
          } else {
            articlesAdded += 1
          }
        }
      }

      if (profile && updatedCanonicals.length > 0) {
        await rescoreUnreadArticles(event, feed.user_id, profile, {
          articleIds: Array.from(new Set(updatedCanonicals)),
        }).catch(() => {})
      }
    }

    return {
      feedId: feed.id,
      feedTitle: feed.title,
      success: true,
      newArticles: articlesAdded
    }
  } catch (error: any) {
    try {
      // last_fetched_at advances on failure too — it means "last attempted".
      // Without this, a persistently failing feed stays "stalest" forever and
      // occupies a slot in every background sync-stale rotation batch
      // (last_error/error_count still record that the attempt failed).
      await db.prepare(
        `UPDATE "Feed"
         SET last_fetched_at = ?,
             last_error = ?,
             error_count = error_count + 1,
             is_active = CASE WHEN error_count + 1 >= 10 THEN 0 ELSE 1 END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ?`
      ).bind(new Date().toISOString(), error.message, feed.id, feed.user_id).run()
    } catch {
      // Ignore errors during error tracking update
    }

    return {
      feedId: feed.id,
      feedTitle: feed.title,
      success: false,
      error: error.message
    }
  }
}
