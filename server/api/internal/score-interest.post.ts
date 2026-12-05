import { getD1 } from '~/server/utils/cloudflare'
import { requireBearerSecret } from '~/server/utils/auth'
import { scoreInterest } from '~/server/utils/interest'

/**
 * POST /api/internal/score-interest — fill `Article.interest` (migration 021)
 * for unscored, unread articles from the last 7 days via TypeSafe Jev.
 * Capped at 45 external calls per Worker invocation to stay safely inside
 * Cloudflare Workers' 50-subrequest Free-plan ceiling, and flushes all
 * updates in a single D1 `db.batch()`.
 */
const DEFAULT_LIMIT = 40
const MAX_LIMIT = 45
const CONCURRENCY = 5

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event)
  await requireBearerSecret(event, config.cronKey)

  const query = getQuery(event)
  const limit = Math.min(Math.max(parseInt(query.limit as string, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT)
  const cutoffIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()

  const db = getD1(event)
  // Direct published_at range uses partial index idx_article_unscored_unread.
  const batch = await db.prepare(
    `
    SELECT a.id, a.title, a.summary, f.title AS feed_title
    FROM "Article" a
    JOIN "Feed" f ON f.id = a.feed_id
    WHERE a.is_read = 0
      AND a.interest IS NULL
      AND a.published_at >= ?
    ORDER BY a.published_at DESC
    LIMIT ?
    `
  ).bind(cutoffIso, limit).all()

  const rows = (batch.results || []) as Array<{
    id: number
    title: string
    summary: string | null
    feed_title: string
  }>

  const scoredPairs: Array<{ id: number; score: number }> = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, rows.length) }, async () => {
      while (next < rows.length) {
        const row = rows[next++]
        const score = await scoreInterest(event, {
          feed: row.feed_title,
          title: row.title,
          summary: row.summary,
        })
        if (score !== null) {
          scoredPairs.push({ id: row.id, score })
        }
      }
    })
  )

  if (scoredPairs.length > 0) {
    await db.batch(
      scoredPairs.map(({ id, score }) =>
        db.prepare('UPDATE "Article" SET interest = ? WHERE id = ?').bind(score, id)
      )
    )
  }

  return { attempted: rows.length, scored: scoredPairs.length, done: rows.length < limit }
})
