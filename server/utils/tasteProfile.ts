/**
 * D1-backed personal taste profile training, persistence, and batch scoring.
 *
 * Bridges the pure transparent model (`utils/tasteModel.ts`) with Reader's D1
 * tables (GoodRead, Highlight, SavedArticle, Article read_progress / skips /
 * fades, FeedTag) and optional SFL saves (`server/utils/sfl.ts`).
 */

import type { H3Event } from 'h3'
import { getD1 } from '~/server/utils/cloudflare'
import { getOptionalSflConfig, listRecentIdeas } from '~/server/utils/sfl'
import { isPersonalUser } from '~/server/utils/personal'
import {
  TASTE_DEFAULTS,
  emptyOverrides,
  normalizeOverrides,
  parseAlsoIn,
  scoreArticleWithTaste,
  trainPersonalTasteModel,
  type ArticleScoringInput,
  type SflTrainingIdea,
  type TasteModel,
  type TasteOverrides,
  type TasteScoreResult,
  type TasteTrainingArticle,
  type TasteTrainingStats,
} from '~/utils/tasteModel'

export interface StoredTasteProfile {
  userId: string
  model: TasteModel
  stats: TasteTrainingStats
  overrides: TasteOverrides
  morningThreshold: number
  trainedAt: string
}

const POSITIVE_LIMIT = 1000
const SKIP_NEGATIVE_LIMIT = 1200
const FADED_NEGATIVE_LIMIT = 600
const SCORE_BATCH_SIZE = 60

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export async function loadTasteProfile(
  event: H3Event,
  userId: string,
): Promise<StoredTasteProfile | null> {
  try {
    const db = getD1(event)
    const row = await db.prepare(
      `
      SELECT user_id, model_json, stats_json, overrides_json, morning_threshold, trained_at
      FROM "TasteProfile"
      WHERE user_id = ?
      `,
    ).bind(userId).first<{
      user_id: string
      model_json: string
      stats_json: string
      overrides_json: string | null
      morning_threshold: number | null
      trained_at: string
    }>()

    if (!row) return null
    const model = safeJsonParse<TasteModel | null>(row.model_json, null)
    if (!model) return null
    const stats = safeJsonParse<TasteTrainingStats>(row.stats_json, {
      stars: 0,
      highlights: 0,
      saves: 0,
      elevates: 0,
      deepReads: 0,
      sflSaves: 0,
      explicitSkips: 0,
      triageSkips: 0,
      faded: 0,
      totalExamples: 0,
    })
    const overrides = normalizeOverrides(safeJsonParse(row.overrides_json, null))
    const morningThreshold =
      typeof row.morning_threshold === 'number' && Number.isFinite(row.morning_threshold)
        ? Math.min(85, Math.max(20, row.morning_threshold))
        : TASTE_DEFAULTS.MORNING_THRESHOLD

    return {
      userId: row.user_id,
      model,
      stats,
      overrides,
      morningThreshold,
      trainedAt: row.trained_at,
    }
  } catch {
    return null
  }
}

export async function loadFeedTagMap(
  event: H3Event,
  userId: string,
): Promise<Map<number, string[]>> {
  const map = new Map<number, string[]>()
  const db = getD1(event)
  const res = await db.prepare(
    `
    SELECT ft.feed_id, t.name
    FROM "FeedTag" ft
    JOIN "Tag" t ON t.id = ft.tag_id
    WHERE t.user_id = ?
    `,
  ).bind(userId).all()

  for (const r of (res.results || []) as Array<{ feed_id: number; name: string }>) {
    const feedId = Number(r.feed_id)
    const list = map.get(feedId) || []
    list.push(String(r.name))
    map.set(feedId, list)
  }
  return map
}

/**
 * Synchronous zero-D1 scoring helper for freshly ingested/synced articles.
 */
export function scoreOneArticleSync(
  profile: StoredTasteProfile | null | undefined,
  input: ArticleScoringInput,
): TasteScoreResult | null {
  if (!profile) return null
  return scoreArticleWithTaste(input, profile.model, profile.overrides)
}

/**
 * Train (or retrain) a user's personal TasteProfile from D1 history + SFL
 * saves, persist it to TasteProfile, and optionally score unread articles.
 */
export async function trainAndSaveTasteProfile(
  event: H3Event,
  user: { id: string; email?: string | null },
  opts: { scoreUnread?: boolean; maxScoreArticles?: number; includeSfl?: boolean } = {},
): Promise<{
  profile: StoredTasteProfile
  scoredCount: number
}> {
  const db = getD1(event)
  const scoreUnread = opts.scoreUnread ?? true
  const maxScoreArticles = opts.maxScoreArticles ?? 1200

  const [existingProfile, feedTags, posRes, skipNegRes, fadedNegRes, sflIdeas] = await Promise.all([
    loadTasteProfile(event, user.id),
    loadFeedTagMap(event, user.id),
    db.prepare(
      `
      SELECT
        a.id,
        a.feed_id,
        f.title AS feed_title,
        a.title,
        a.summary,
        a.author,
        a.url,
        a.url_norm,
        a.published_at,
        a.is_read,
        a.read_at,
        a.read_progress,
        a.rested_at,
        a.skipped_at,
        a.sfl_idea_id,
        (CASE WHEN gr.id IS NOT NULL THEN 1 ELSE 0 END) AS is_good_read,
        (CASE WHEN sa.id IS NOT NULL THEN 1 ELSE 0 END) AS is_saved,
        (SELECT COUNT(*) FROM "Highlight" h WHERE h.article_id = a.id AND h.user_id = f.user_id) AS highlight_count,
        COALESCE(gr.created_at, sa.saved_at, a.progress_updated_at, a.read_at, a.published_at) AS engaged_at
      FROM "Article" a
      JOIN "Feed" f ON f.id = a.feed_id
      LEFT JOIN "GoodRead" gr ON gr.article_id = a.id AND gr.user_id = f.user_id
      LEFT JOIN "SavedArticle" sa ON sa.article_id = a.id AND sa.user_id = f.user_id
      WHERE f.user_id = ?
        AND COALESCE(a.source, '') != 'ai-digest'
        AND (
          gr.id IS NOT NULL
          OR sa.id IS NOT NULL
          OR a.sfl_idea_id IS NOT NULL
          OR a.read_progress >= 0.25
          OR EXISTS (SELECT 1 FROM "Highlight" h2 WHERE h2.article_id = a.id AND h2.user_id = f.user_id)
        )
      ORDER BY engaged_at DESC
      LIMIT ?
      `,
    ).bind(user.id, POSITIVE_LIMIT).all(),
    // Explicit skips and fast triage swipes (separated from faded rows so
    // nightly rest-faded timestamps never crowd out real user skip history).
    db.prepare(
      `
      SELECT
        a.id,
        a.feed_id,
        f.title AS feed_title,
        a.title,
        a.summary,
        a.author,
        a.url,
        a.url_norm,
        a.published_at,
        a.is_read,
        a.read_at,
        a.read_progress,
        a.rested_at,
        a.skipped_at,
        a.sfl_idea_id
      FROM "Article" a
      JOIN "Feed" f ON f.id = a.feed_id
      WHERE f.user_id = ?
        AND COALESCE(a.source, '') != 'ai-digest'
        AND a.canonical_article_id IS NULL
        AND a.sfl_idea_id IS NULL
        AND a.read_progress < 0.15
        AND (
          a.skipped_at IS NOT NULL
          OR (a.is_read = 1 AND a.read_at IS NOT NULL)
        )
        AND NOT EXISTS (SELECT 1 FROM "SavedArticle" sa WHERE sa.article_id = a.id AND sa.user_id = f.user_id)
        AND NOT EXISTS (SELECT 1 FROM "GoodRead" gr WHERE gr.article_id = a.id AND gr.user_id = f.user_id)
        AND NOT EXISTS (SELECT 1 FROM "Highlight" h WHERE h.article_id = a.id AND h.user_id = f.user_id)
      ORDER BY COALESCE(a.skipped_at, a.read_at, a.published_at) DESC
      LIMIT ?
      `,
    ).bind(user.id, SKIP_NEGATIVE_LIMIT).all(),
    // Soft neglect from faded articles — ONLY posts published AFTER the user
    // subscribed to the feed, so initial historical backfills never penalize
    // newly subscribed slow blogs.
    db.prepare(
      `
      SELECT
        a.id,
        a.feed_id,
        f.title AS feed_title,
        a.title,
        a.summary,
        a.author,
        a.url,
        a.url_norm,
        a.published_at,
        a.is_read,
        a.read_at,
        a.read_progress,
        a.rested_at,
        a.skipped_at,
        a.sfl_idea_id
      FROM "Article" a
      JOIN "Feed" f ON f.id = a.feed_id
      WHERE f.user_id = ?
        AND COALESCE(a.source, '') != 'ai-digest'
        AND a.canonical_article_id IS NULL
        AND a.sfl_idea_id IS NULL
        AND a.read_progress < 0.15
        AND a.rested_at IS NOT NULL
        AND a.read_at IS NULL
        AND a.skipped_at IS NULL
        AND (a.published_at IS NULL OR f.created_at IS NULL OR a.published_at >= f.created_at)
        AND NOT EXISTS (SELECT 1 FROM "SavedArticle" sa WHERE sa.article_id = a.id AND sa.user_id = f.user_id)
        AND NOT EXISTS (SELECT 1 FROM "GoodRead" gr WHERE gr.article_id = a.id AND gr.user_id = f.user_id)
        AND NOT EXISTS (SELECT 1 FROM "Highlight" h WHERE h.article_id = a.id AND h.user_id = f.user_id)
      ORDER BY COALESCE(a.published_at, a.created_at) DESC
      LIMIT ?
      `,
    ).bind(user.id, FADED_NEGATIVE_LIMIT).all(),
    (async (): Promise<SflTrainingIdea[]> => {
      if (opts.includeSfl === false) return []
      if (!isPersonalUser(event, { email: user.email ?? undefined })) return []
      const cfg = getOptionalSflConfig(event)
      if (!cfg) return []
      return listRecentIdeas(cfg, { perTypeLimit: 80 })
    })(),
  ])

  const seenIds = new Set<number>()
  const trainingArticles: TasteTrainingArticle[] = []

  const pushRow = (r: any, isPositiveQuery: boolean) => {
    const id = Number(r.id)
    if (seenIds.has(id)) return
    seenIds.add(id)
    const feedId = Number(r.feed_id)
    trainingArticles.push({
      id,
      feedId,
      feedTitle: String(r.feed_title || ''),
      title: String(r.title || ''),
      summary: r.summary ?? null,
      author: r.author ?? null,
      url: r.url ?? null,
      urlNorm: r.url_norm ?? null,
      tags: feedTags.get(feedId) || [],
      publishedAt: r.published_at ?? null,
      isRead: Boolean(r.is_read),
      readAt: r.read_at ?? null,
      readProgress: Number(r.read_progress || 0),
      restedAt: r.rested_at ?? null,
      skippedAt: r.skipped_at ?? null,
      sflIdeaId: r.sfl_idea_id ?? null,
      isStarredGoodRead: isPositiveQuery ? Boolean(r.is_good_read) : false,
      isSaved: isPositiveQuery ? Boolean(r.is_saved) : false,
      highlightCount: isPositiveQuery ? Number(r.highlight_count || 0) : 0,
      engagedAt: isPositiveQuery ? (r.engaged_at ?? null) : null,
    })
  }

  for (const r of posRes.results || []) pushRow(r, true)
  for (const r of skipNegRes.results || []) pushRow(r, false)
  for (const r of fadedNegRes.results || []) pushRow(r, false)

  const { model, stats } = trainPersonalTasteModel(trainingArticles, sflIdeas)
  const overrides = existingProfile?.overrides ?? emptyOverrides()
  const morningThreshold = existingProfile?.morningThreshold ?? TASTE_DEFAULTS.MORNING_THRESHOLD

  await db.prepare(
    `
    INSERT INTO "TasteProfile" (user_id, model_json, stats_json, overrides_json, morning_threshold, trained_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id) DO UPDATE SET
      model_json = excluded.model_json,
      stats_json = excluded.stats_json,
      trained_at = excluded.trained_at,
      updated_at = CURRENT_TIMESTAMP
    `,
  ).bind(
    user.id,
    JSON.stringify(model),
    JSON.stringify(stats),
    JSON.stringify(overrides),
    morningThreshold,
    model.trainedAt,
  ).run()

  const profile: StoredTasteProfile = {
    userId: user.id,
    model,
    stats,
    overrides,
    morningThreshold,
    trainedAt: model.trainedAt,
  }

  let scoredCount = 0
  if (scoreUnread) {
    scoredCount = await rescoreUnreadArticles(event, user.id, profile, {
      feedTags,
      limit: maxScoreArticles,
    })
  }

  return { profile, scoredCount }
}

/**
 * Re-score unread canonical articles for a user and persist taste_score +
 * taste_reasons in batched D1 writes.
 */
export async function rescoreUnreadArticles(
  event: H3Event,
  userId: string,
  profile: StoredTasteProfile,
  opts: { feedTags?: Map<number, string[]>; limit?: number; articleIds?: number[] } = {},
): Promise<number> {
  const db = getD1(event)
  const feedTags = opts.feedTags ?? (await loadFeedTagMap(event, userId))
  const limit = Math.min(Math.max(opts.limit ?? 1200, 1), 2500)

  let rows: any[] = []
  if (opts.articleIds && opts.articleIds.length > 0) {
    const CHUNK = 85
    for (let i = 0; i < opts.articleIds.length; i += CHUNK) {
      const slice = opts.articleIds.slice(i, i + CHUNK)
      const ph = slice.map(() => '?').join(',')
      const res = await db.prepare(
        `
        SELECT a.id, a.feed_id, f.title AS feed_title, f.kind AS feed_kind, f.half_life_hours,
               a.title, a.summary, a.author, a.url, a.source, a.interest, a.also_in
        FROM "Article" a
        JOIN "Feed" f ON f.id = a.feed_id
        WHERE f.user_id = ? AND a.id IN (${ph})
        `,
      ).bind(userId, ...slice).all()
      rows.push(...(res.results || []))
    }
  } else {
    const res = await db.prepare(
      `
      SELECT a.id, a.feed_id, f.title AS feed_title, f.kind AS feed_kind, f.half_life_hours,
             a.title, a.summary, a.author, a.url, a.source, a.interest, a.also_in
      FROM "Article" a
      JOIN "Feed" f ON f.id = a.feed_id
      WHERE f.user_id = ?
        AND a.is_read = 0
        AND a.canonical_article_id IS NULL
      ORDER BY COALESCE(a.published_at, a.created_at) DESC
      LIMIT ?
      `,
    ).bind(userId, limit).all()
    rows = res.results || []
  }

  if (!rows.length) return 0

  const updates: Array<{ id: number; score: number; reasonsJson: string }> = []
  for (const r of rows) {
    const feedId = Number(r.feed_id)
    const scored = scoreArticleWithTaste(
      {
        feedId,
        feedTitle: String(r.feed_title || ''),
        feedKind: r.feed_kind ?? null,
        feedHalfLifeHours: r.half_life_hours != null ? Number(r.half_life_hours) : null,
        title: String(r.title || ''),
        summary: r.summary ?? null,
        author: r.author ?? null,
        url: r.url ?? null,
        source: r.source ?? null,
        tags: feedTags.get(feedId) || [],
        interest: r.interest != null ? Number(r.interest) : null,
        alsoIn: parseAlsoIn(r.also_in),
      },
      profile.model,
      profile.overrides,
    )
    updates.push({
      id: Number(r.id),
      score: scored.score,
      reasonsJson: JSON.stringify(scored.reasons),
    })
  }

  for (let i = 0; i < updates.length; i += SCORE_BATCH_SIZE) {
    const slice = updates.slice(i, i + SCORE_BATCH_SIZE)
    await db.batch(
      slice.map((u) =>
        db.prepare('UPDATE "Article" SET taste_score = ?, taste_reasons = ? WHERE id = ?').bind(
          u.score,
          u.reasonsJson,
          u.id,
        ),
      ),
    )
  }

  return updates.length
}

/**
 * Persist manual boost/mute overrides and/or morning threshold, then
 * immediately rescore unread articles so the Deck reflects the change.
 */
export async function saveTasteOverrides(
  event: H3Event,
  user: { id: string; email?: string | null },
  patch: { overrides?: Partial<TasteOverrides>; morningThreshold?: number },
): Promise<{ profile: StoredTasteProfile; scoredCount: number }> {
  let profile = await loadTasteProfile(event, user.id)
  if (!profile) {
    const trained = await trainAndSaveTasteProfile(event, user, { scoreUnread: false })
    profile = trained.profile
  }

  const nextOverrides = patch.overrides
    ? normalizeOverrides({ ...profile.overrides, ...patch.overrides })
    : profile.overrides

  const nextThreshold =
    typeof patch.morningThreshold === 'number' && Number.isFinite(patch.morningThreshold)
      ? Math.round(Math.min(85, Math.max(20, patch.morningThreshold)))
      : profile.morningThreshold

  const db = getD1(event)
  await db.prepare(
    `
    UPDATE "TasteProfile"
    SET overrides_json = ?, morning_threshold = ?, updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ?
    `,
  ).bind(JSON.stringify(nextOverrides), nextThreshold, user.id).run()

  const updated: StoredTasteProfile = {
    ...profile,
    overrides: nextOverrides,
    morningThreshold: nextThreshold,
  }

  const scoredCount = await rescoreUnreadArticles(event, user.id, updated)
  return { profile: updated, scoredCount }
}
