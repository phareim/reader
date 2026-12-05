import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { syncSingleFeed, type SyncResult } from '~/server/utils/feedSync'

const DEFAULT_BATCH_LIMIT = 15
const MAX_BATCH_LIMIT = 15

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  const db = getD1(event)

  const body = (await readBody(event).catch(() => null)) || {}
  const offset = Math.max(parseInt(String(body.offset ?? 0), 10) || 0, 0)
  const limit = Math.min(Math.max(parseInt(String(body.limit ?? DEFAULT_BATCH_LIMIT), 10) || DEFAULT_BATCH_LIMIT, 1), MAX_BATCH_LIMIT)

  // Only pull real RSS feeds (skip push-only found:// and manual:// pseudo-feeds)
  // and page at <=15 per invocation to stay under Workers' 50-subrequest limit.
  const feedsResult = await db.prepare(
    `
    SELECT id, url, title, user_id
    FROM "Feed"
    WHERE user_id = ? AND is_active = 1 AND kind = 'rss'
    ORDER BY last_fetched_at ASC NULLS FIRST, id ASC
    LIMIT ? OFFSET ?
    `
  ).bind(user.id, limit + 1, offset).all()

  const rows = feedsResult.results || []
  const hasMore = rows.length > limit
  const feeds = hasMore ? rows.slice(0, limit) : rows

  if (feeds.length === 0) {
    return {
      results: [],
      summary: { total: 0, succeeded: 0, failed: 0, newArticles: 0 },
      hasMore: false,
      nextOffset: offset,
    }
  }

  const concurrencyLimit = 5
  const results: SyncResult[] = []

  for (let i = 0; i < feeds.length; i += concurrencyLimit) {
    const batch = feeds.slice(i, i + concurrencyLimit)
    const batchResults = await Promise.allSettled(
      batch.map((feed) => syncSingleFeed(event, feed as any))
    )

    results.push(...batchResults.map((r, idx) =>
      r.status === 'fulfilled'
        ? r.value
        : {
            feedId: batch[idx].id as number,
            feedTitle: batch[idx].title as string,
            success: false,
            error: 'Unexpected error during sync'
          }
    ))
  }

  const summary = {
    total: results.length,
    succeeded: results.filter((r) => r.success).length,
    failed: results.filter((r) => !r.success).length,
    newArticles: results.reduce((sum, r) => sum + (r.newArticles || 0), 0)
  }

  return {
    results,
    summary,
    hasMore,
    nextOffset: offset + feeds.length,
  }
})
