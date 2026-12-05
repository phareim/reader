import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { RESTORE_MIN, RESTORE_MAX } from '~/utils/readingPosition'
import { DECAY } from '~/utils/decay'

// SQL mirror of utils/decay.ts decayAge/hasFaded — age in hours over the
// feed's half-life (NULL/0 and the ∞ sentinel fall back to the default for
// ordering; ∞ additionally never fades). Only rss feeds fade; found/manual
// are push-curated and keep their backlog.
const AGE_HOURS = `(julianday('now') - julianday(COALESCE(a.published_at, a.created_at))) * 24.0`
const HALF_LIFE_HOURS = `COALESCE(NULLIF(NULLIF(f.half_life_hours, 0), ${DECAY.FOREVER_HOURS}), ${DECAY.DEFAULT_HALF_LIFE_HOURS})`
// Gentle re-rank from the TypeSafe interest score (server/utils/interest.ts,
// migration 021): 0.75..1.25, unscored (NULL) is neutral 1.0. Mirrors
// utils/decay.ts interestBoost — change in lockstep. Ordering only: the fade
// filter below deliberately keeps using AGE_HOURS/HALF_LIFE_HOURS un-boosted.
const INTEREST_BOOST = `(0.75 + 0.25 * COALESCE(a.interest, 1))`
const DECAY_AGE = `${AGE_HOURS} / (${HALF_LIFE_HOURS} * ${INTEREST_BOOST})`
// Feed ids are bound up to this many; the query binds a handful of other
// values too, and D1 caps a statement at 100 bound parameters.
const MAX_BOUND_FEED_IDS = 90

export default defineEventHandler(async (event) => {
  // Auth required — results are always scoped to the caller's own feeds.
  const user = await getAuthenticatedUser(event)

  const query = getQuery(event)

  const feedIdParam = query.feedId as string | undefined
  const feedIdsParam = query.feedIds as string | undefined
  const tagParam = (query.tag as string | undefined)?.trim()
  const isRead = query.isRead === 'true' ? true : query.isRead === 'false' ? false : undefined
  const isStarred = query.isStarred === 'true' ? true : undefined
  const excludeSaved = query.excludeSaved === 'true'
  // Articles the reader is partway through (the shelf's "Continue reading"
  // strip): unread, with a saved position inside the restore band.
  const inProgress = query.inProgress === 'true'
  // Half-life mode (the deck/grid entrance): order by age-in-half-lives and
  // fade articles past the horizon. Never combined with inProgress — the
  // "Continue reading" strip must not lose a half-read article.
  const decay = query.decay === 'true' && !inProgress
  // Clamped at both ends: a negative LIMIT means "no limit" to SQLite.
  const limit = Math.min(Math.max(parseInt(query.limit as string) || 50, 1), 200)
  const offset = parseInt(query.offset as string) || 0

  try {
    const db = getD1(event)

    let allowedFeedIds: number[] | undefined

    // Handle single feedId
    if (feedIdParam !== undefined) {
      const parsedFeedId = Number(feedIdParam)

      if (Number.isNaN(parsedFeedId)) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Invalid feed ID'
        })
      }

      const feed = await db.prepare('SELECT id FROM "Feed" WHERE id = ? AND user_id = ?')
        .bind(parsedFeedId, user.id)
        .first()

      if (!feed) {
        throw createError({
          statusCode: 404,
          statusMessage: 'Feed not found'
        })
      }

      allowedFeedIds = [parsedFeedId]
    }
    // Handle tag filter
    else if (tagParam) {
      const tag = await db.prepare(
        'SELECT id FROM "Tag" WHERE user_id = ? AND name = ? COLLATE NOCASE'
      ).bind(user.id, tagParam).first<{ id: number }>()

      if (!tag) {
        throw createError({
          statusCode: 404,
          statusMessage: 'Tag not found'
        })
      }

      const feedsResult = await db.prepare(
        'SELECT ft.feed_id AS id FROM "FeedTag" ft JOIN "Feed" f ON f.id = ft.feed_id WHERE ft.tag_id = ? AND f.user_id = ?'
      ).bind(tag.id, user.id).all()

      allowedFeedIds = (feedsResult.results || []).map((row: any) => row.id)
    }
    // Handle multiple feedIds
    else if (feedIdsParam) {
      const requestedFeedIds = feedIdsParam
        .split(',')
        .map(id => Number(id.trim()))
        .filter(id => !Number.isNaN(id))

      if (requestedFeedIds.length === 0) {
        throw createError({
          statusCode: 400,
          statusMessage: 'Invalid feed IDs'
        })
      }

      const placeholders = requestedFeedIds.map(() => '?').join(',')
      const feedsResult = await db.prepare(
        `SELECT id FROM "Feed" WHERE user_id = ? AND id IN (${placeholders})`
      ).bind(user.id, ...requestedFeedIds).all()

      allowedFeedIds = (feedsResult.results || []).map((feed: any) => feed.id)

      if (!allowedFeedIds || allowedFeedIds.length === 0) {
        return {
          articles: [],
          hasMore: false
        }
      }
    }
    // No specific feed - filter by user's feeds
    else if (user) {
      const feedsResult = await db.prepare('SELECT id FROM "Feed" WHERE user_id = ?')
        .bind(user.id)
        .all()
      allowedFeedIds = (feedsResult.results || []).map((feed: any) => feed.id)
    }

    if (!allowedFeedIds || allowedFeedIds.length === 0) {
      return {
        articles: [],
        hasMore: false
      }
    }

    const params: any[] = []
    // D1 rejects a statement with more than 100 bound parameters, so an
    // account with many feeds gets its feed ids written into the SQL instead.
    // Safe: they are integer ids read back from D1 above, never caller text.
    const inlineFeedIds = allowedFeedIds.length > MAX_BOUND_FEED_IDS
    let where = inlineFeedIds
      ? `a.feed_id IN (${allowedFeedIds.map(Number).filter(Number.isSafeInteger).join(',')})`
      : `a.feed_id IN (${allowedFeedIds.map(() => '?').join(',')})`
    if (!inlineFeedIds) params.push(...allowedFeedIds)

    if (isRead !== undefined) {
      where += ' AND a.is_read = ?'
      params.push(isRead ? 1 : 0)
    }

    if (isStarred !== undefined) {
      where += ' AND a.is_starred = 1'
    }

    if (excludeSaved) {
      where += ' AND a.id NOT IN (SELECT article_id FROM "SavedArticle" WHERE user_id = ?)'
      params.push(user.id)
    }

    if (inProgress) {
      // Explicit `read_progress > 0` lets SQLite choose partial index idx_article_in_progress.
      where += ' AND a.is_read = 0 AND a.read_progress > 0 AND a.read_progress >= ? AND a.read_progress <= ?'
      params.push(RESTORE_MIN, RESTORE_MAX)
    }

    if (decay) {
      // Fade rss articles past the horizon. The ∞ pace never fades, and a
      // NULL/unparseable date makes julianday NULL — keep those rows rather
      // than silently losing them.
      where += ` AND (f.kind != 'rss' OR f.half_life_hours = ${DECAY.FOREVER_HOURS} OR julianday(COALESCE(a.published_at, a.created_at)) IS NULL OR ${AGE_HOURS} < ${HALF_LIFE_HOURS} * ${DECAY.FADE_HORIZON})`
    }

    // In-progress rows order by most recently touched (pre-013 positions
    // have no timestamp and sort last). Decay mode orders by age measured in
    // half-lives, so a slow feed's week-old essay ranks with today's news
    // (NULL decay ages — unparseable dates — sort last, not first).
    // Everything else by publish date.
    const orderBy = inProgress
      ? 'a.progress_updated_at IS NULL, a.progress_updated_at DESC, a.published_at DESC'
      : decay
        ? `(${DECAY_AGE}) IS NULL, ${DECAY_AGE} ASC, a.published_at DESC`
        : 'a.published_at DESC'

    // hasMore comes from fetching one row past the page. The COUNT(*) this
    // replaced re-scanned the whole unread set on every page (decay ordering
    // can't use an index), doubling each list load's D1 rows read.
    const articlesResult = await db.prepare(
      `
      SELECT
        a.id,
        a.feed_id,
        a.guid,
        a.title,
        a.url,
        a.author,
        a.summary,
        a.image_url,
        a.full_text_status,
        a.published_at,
        a.is_read,
        a.is_starred,
        a.read_at,
        a.read_progress,
        f.title AS feed_title,
        f.favicon_url AS feed_favicon
      FROM "Article" a
      JOIN "Feed" f ON f.id = a.feed_id
      WHERE ${where}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
      `
    ).bind(...params, limit + 1, offset).all()

    const rows = (articlesResult.results || []) as any[]
    const hasMore = rows.length > limit

    return {
      articles: rows.slice(0, limit).map((article: any) => ({
        id: article.id,
        feedId: article.feed_id,
        feedTitle: article.feed_title,
        feedFavicon: article.feed_favicon,
        guid: article.guid,
        title: article.title,
        url: article.url,
        author: article.author,
        content: null,
        summary: article.summary,
        imageUrl: article.image_url,
        fullTextStatus: article.full_text_status,
        publishedAt: article.published_at,
        isRead: Boolean(article.is_read),
        isStarred: Boolean(article.is_starred),
        readAt: article.read_at,
        readProgress: article.read_progress ?? 0
      })),
      hasMore
    }
  } catch (error: any) {
    if (error.statusCode) {
      throw error
    }

    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch articles',
      message: error.message
    })
  }
})
