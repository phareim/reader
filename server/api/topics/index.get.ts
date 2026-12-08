import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { DECAY } from '~/utils/decay'
import { TOPIC_DEFAULTS, rankTopics, type TopicMetrics } from '~/utils/topics'

// SQL mirror of utils/decay.ts (same exact fade horizon as /api/articles).
const AGE_HOURS = `(julianday('now') - julianday(COALESCE(a.published_at, a.created_at))) * 24.0`
const HALF_LIFE_HOURS = `COALESCE(NULLIF(NULLIF(f.half_life_hours, 0), ${DECAY.FOREVER_HOURS}), ${DECAY.DEFAULT_HALF_LIFE_HOURS})`
const FLOWING_PREDICATE = `a.id IS NOT NULL AND (f.kind != 'rss' OR f.half_life_hours = ${DECAY.FOREVER_HOURS} OR julianday(COALESCE(a.published_at, a.created_at)) IS NULL OR ${AGE_HOURS} < ${HALF_LIFE_HOURS} * ${DECAY.FADE_HORIZON})`

/**
 * GET /api/topics
 *
 * Returns the user's eligible feed tags enriched with live flow, freshness
 * (last 72h), TypeSafe interest quality, and recent engagement (last 30d
 * saves/highlights/good-reads), dynamically ranked so the client can surface
 * a calm, right-sized selection of topics to read right now.
 */
export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)

  try {
    const db = getD1(event)
    const nowMs = Date.now()
    const freshCutoffIso = new Date(nowMs - TOPIC_DEFAULTS.FRESH_WINDOW_HOURS * 3_600_000).toISOString()
    const activityCutoffIso = new Date(nowMs - TOPIC_DEFAULTS.ACTIVITY_WINDOW_DAYS * 86_400_000).toISOString()

    const [statsResult, activityResult] = await db.batch([
      db.prepare(
        `
        SELECT
          t.name AS slug,
          COUNT(DISTINCT f.id) AS feed_count,
          COUNT(CASE WHEN ${FLOWING_PREDICATE} THEN 1 END) AS flowing_count,
          COUNT(CASE
            WHEN ${FLOWING_PREDICATE}
              AND COALESCE(a.published_at, a.created_at) >= ?
            THEN 1
          END) AS fresh_count,
          COUNT(CASE
            WHEN ${FLOWING_PREDICATE}
              AND a.interest >= ?
            THEN 1
          END) AS high_interest_count,
          AVG(CASE
            WHEN ${FLOWING_PREDICATE}
            THEN COALESCE(a.interest, 1.0)
          END) AS avg_interest,
          MAX(CASE
            WHEN ${FLOWING_PREDICATE}
            THEN COALESCE(a.published_at, a.created_at)
          END) AS newest_at
        FROM "Tag" t
        JOIN "FeedTag" ft ON ft.tag_id = t.id
        JOIN "Feed" f ON f.id = ft.feed_id AND f.user_id = t.user_id AND f.kind != 'manual'
        LEFT JOIN "Article" a
          ON a.feed_id = f.id
          AND a.is_read = 0
          AND a.canonical_article_id IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM "SavedArticle" sa
            WHERE sa.article_id = a.id AND sa.user_id = t.user_id
          )
        WHERE t.user_id = ?
        GROUP BY t.id, t.name
        `,
      ).bind(freshCutoffIso, TOPIC_DEFAULTS.HIGH_INTEREST_THRESHOLD, user.id),
      db.prepare(
        `
        SELECT t.name AS slug, COUNT(*) AS activity
        FROM (
          SELECT a.feed_id
          FROM "SavedArticle" sa
          JOIN "Article" a ON a.id = sa.article_id
          WHERE sa.user_id = ? AND sa.saved_at >= ?
          UNION ALL
          SELECT a.feed_id
          FROM "GoodRead" gr
          JOIN "Article" a ON a.id = gr.article_id
          WHERE gr.user_id = ? AND gr.created_at >= ?
          UNION ALL
          SELECT a.feed_id
          FROM "Highlight" h
          JOIN "Article" a ON a.id = h.article_id
          WHERE h.user_id = ? AND h.created_at >= ?
        ) act
        JOIN "FeedTag" ft ON ft.feed_id = act.feed_id
        JOIN "Tag" t ON t.id = ft.tag_id AND t.user_id = ?
        GROUP BY t.id, t.name
        `,
      ).bind(
        user.id, activityCutoffIso,
        user.id, activityCutoffIso,
        user.id, activityCutoffIso,
        user.id,
      ),
    ])

    const activityMap = new Map<string, number>()
    for (const row of (activityResult.results || []) as any[]) {
      activityMap.set(String(row.slug).toLowerCase(), Number(row.activity || 0))
    }

    const metrics: TopicMetrics[] = ((statsResult.results || []) as any[]).map((row) => ({
      slug: String(row.slug),
      feedCount: Number(row.feed_count || 0),
      flowingCount: Number(row.flowing_count || 0),
      freshCount: Number(row.fresh_count || 0),
      highInterestCount: Number(row.high_interest_count || 0),
      avgInterest: row.avg_interest != null ? Number(row.avg_interest) : 1.0,
      recentActivity: activityMap.get(String(row.slug).toLowerCase()) || 0,
      newestAt: row.newest_at ? String(row.newest_at) : null,
    }))

    const topics = rankTopics(metrics, { nowMs })

    return {
      topics,
      featuredSlugs: topics.filter((t) => t.featured).map((t) => t.slug),
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch topics',
      message: error.message,
    })
  }
})
