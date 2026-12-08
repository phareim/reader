import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { RESTORE_MIN, RESTORE_MAX } from '~/utils/readingPosition'
import { DECAY } from '~/utils/decay'
import {
  TASTE_DEFAULTS,
  diversifyFeedOrder,
  parseAlsoIn,
  parseTasteReasons,
} from '~/utils/tasteModel'

// SQL mirror of utils/decay.ts decayAge/hasFaded — age in hours over the
// feed's half-life (NULL/0 and the ∞ sentinel fall back to the default for
// ordering; ∞ additionally never fades). Only rss feeds fade; found/manual
// are push-curated and keep their backlog.
const AGE_HOURS = `(julianday('now') - julianday(COALESCE(a.published_at, a.created_at))) * 24.0`
const HALF_LIFE_HOURS = `COALESCE(NULLIF(NULLIF(f.half_life_hours, 0), ${DECAY.FOREVER_HOURS}), ${DECAY.DEFAULT_HALF_LIFE_HOURS})`
// Gentle re-rank from the TypeSafe interest score (server/utils/interest.ts,
// migration 021): 0.75..1.25, unscored (NULL) is neutral 1.0.
const INTEREST_BOOST = `(0.75 + 0.25 * COALESCE(a.interest, 1))`
// Personal taste multiplier (utils/decay.ts tasteBoost, migration 023):
// 0.45..1.80 from taste_score (0..100), falling back to INTEREST_BOOST when
// unscored. Ordering only — the fade filter stays un-boosted.
const TASTE_BOOST = `CASE WHEN a.taste_score IS NOT NULL THEN (0.45 + 1.35 * (a.taste_score / 100.0)) ELSE ${INTEREST_BOOST} END`
const DECAY_AGE = `${AGE_HOURS} / (${HALF_LIFE_HOURS} * ${TASTE_BOOST})`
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
  // Optional surfacing filter (`morning` | `all`): applies only to unread
  // decay views without a single-feed filter so opening a specific feed
  // always shows every item in it.
  const surfaceParam = query.surface === 'morning' || query.surface === 'all' ? query.surface : undefined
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

    // Suppress cross-source duplicate tombstones from unread/default feeds
    // (their signal is already rolled into the canonical row's `also_in`).
    if (isRead !== true) {
      where += ' AND a.canonical_article_id IS NULL'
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

    // Morning surfacing filter: keep only high-signal picks when the user has
    // a trained TasteProfile and requested `surface=morning`. Single-feed views
    // never hide items behind the morning cutoff.
    let hasTasteProfile = false
    let morningThreshold: number = TASTE_DEFAULTS.MORNING_THRESHOLD
    let effectiveSurface: 'morning' | 'all' | undefined = surfaceParam
    const baseWhereBeforeMorning = where
    const baseParamsBeforeMorning = [...params]

    if (surfaceParam && decay && feedIdParam === undefined) {
      try {
        const tp = await db.prepare(
          'SELECT morning_threshold FROM "TasteProfile" WHERE user_id = ?'
        ).bind(user.id).first<{ morning_threshold: number | null }>()
        if (tp) {
          hasTasteProfile = true
          if (typeof tp.morning_threshold === 'number' && Number.isFinite(tp.morning_threshold)) {
            morningThreshold = tp.morning_threshold
          }
        }
      } catch {
        // Table not migrated yet or mock DB without TasteProfile — fail soft
      }

      if (surfaceParam === 'morning' && hasTasteProfile) {
        where += ` AND (a.taste_score IS NULL OR a.taste_score >= ? OR (f.kind != 'rss' AND a.taste_score >= 30) OR a.also_in IS NOT NULL OR a.interest >= 1.35)`
        params.push(morningThreshold)
      } else if (surfaceParam === 'morning' && !hasTasteProfile) {
        effectiveSurface = 'all'
      }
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
        a.source,
        a.taste_score,
        a.taste_reasons,
        a.also_in,
        f.title AS feed_title,
        f.favicon_url AS feed_favicon,
        f.kind AS feed_kind
      FROM "Article" a
      JOIN "Feed" f ON f.id = a.feed_id
      WHERE ${where}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
      `
    ).bind(...params, limit + 1, offset).all()

    const rows = (articlesResult.results || []) as any[]
    const hasMore = rows.length > limit

    let mapped = rows.slice(0, limit).map((article: any) => {
      const base: Record<string, any> = {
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
        readProgress: article.read_progress ?? 0,
      }
      if (article.feed_kind != null) base.feedKind = article.feed_kind
      if (article.source != null) base.source = article.source
      if (article.taste_score != null) base.tasteScore = Number(article.taste_score)
      const reasons = parseTasteReasons(article.taste_reasons)
      if (reasons.length > 0) base.tasteReasons = reasons
      const alsoIn = parseAlsoIn(article.also_in)
      if (alsoIn.length > 0) base.alsoIn = alsoIn
      return base
    })

    // Gentle feed diversity on the first page of morning/curated Deck so one
    // high-volume feed never claims more than 2 consecutive top slots.
    if (effectiveSurface === 'morning' && offset === 0 && mapped.length > 2) {
      mapped = diversifyFeedOrder(mapped, TASTE_DEFAULTS.MAX_CONSECUTIVE_PER_FEED)
    }

    const response: Record<string, any> = {
      articles: mapped,
      hasMore,
    }

    if (surfaceParam) {
      response.surfaceMode = effectiveSurface
      response.hasTasteProfile = hasTasteProfile
      response.morningThreshold = morningThreshold
      // Only compute the lower-priority hidden count when near/at the end of
      // the morning picks so normal full pages cost zero extra D1 reads.
      if (effectiveSurface === 'morning' && hasTasteProfile && !hasMore && mapped.length < 15) {
        try {
          const hidden = await db.prepare(
            `
            SELECT COUNT(*) AS n
            FROM "Article" a
            JOIN "Feed" f ON f.id = a.feed_id
            WHERE ${baseWhereBeforeMorning}
              AND a.taste_score IS NOT NULL
              AND a.taste_score < ?
              AND NOT (f.kind != 'rss' AND a.taste_score >= 30)
              AND a.also_in IS NULL
              AND COALESCE(a.interest, 0) < 1.35
            `,
          ).bind(...baseParamsBeforeMorning, morningThreshold).first<{ n: number }>()
          response.filteredOutCount = Number(hidden?.n ?? 0)
        } catch {
          response.filteredOutCount = 0
        }
      }
    }

    return response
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
