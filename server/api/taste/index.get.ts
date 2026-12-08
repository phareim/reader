import { getAuthenticatedUser } from '~/server/utils/auth'
import { getD1 } from '~/server/utils/cloudflare'
import { loadTasteProfile } from '~/server/utils/tasteProfile'
import {
  TASTE_DEFAULTS,
  emptyOverrides,
  parseAlsoIn,
  parseTasteReasons,
} from '~/utils/tasteModel'

/**
 * GET /api/taste — transparent view of the user's personal taste model:
 * training signal counts, top boosted/sunk feeds, learned keywords (Reader &
 * SFL), authors, domains, manual overrides, dedupe stats, and top live picks.
 */
export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  const db = getD1(event)

  const [profile, dedupeRow, previewRes, feedRowsRes] = await Promise.all([
    loadTasteProfile(event, user.id),
    db.prepare(
      `
      SELECT COUNT(*) AS folded
      FROM "Article" a
      JOIN "Feed" f ON f.id = a.feed_id
      WHERE f.user_id = ? AND a.canonical_article_id IS NOT NULL
      `,
    ).bind(user.id).first<{ folded: number }>().catch(() => ({ folded: 0 })),
    db.prepare(
      `
      SELECT
        a.id, a.feed_id, f.title AS feed_title, a.title, a.url, a.author,
        a.source, a.published_at, a.taste_score, a.taste_reasons, a.also_in
      FROM "Article" a
      JOIN "Feed" f ON f.id = a.feed_id
      WHERE f.user_id = ?
        AND a.is_read = 0
        AND a.canonical_article_id IS NULL
        AND a.taste_score IS NOT NULL
      ORDER BY a.taste_score DESC, COALESCE(a.published_at, a.created_at) DESC
      LIMIT 8
      `,
    ).bind(user.id).all().catch(() => ({ results: [] })),
    db.prepare(
      'SELECT id, title, kind FROM "Feed" WHERE user_id = ? ORDER BY title COLLATE NOCASE ASC',
    ).bind(user.id).all().catch(() => ({ results: [] })),
  ])

  const feedList = ((feedRowsRes.results || []) as any[]).map((f) => ({
    id: Number(f.id),
    title: String(f.title || ''),
    kind: String(f.kind || 'rss'),
  }))

  if (!profile) {
    return {
      trained: false,
      trainedAt: null,
      morningThreshold: TASTE_DEFAULTS.MORNING_THRESHOLD,
      overrides: emptyOverrides(),
      stats: null,
      foldedDuplicates: Number(dedupeRow?.folded ?? 0),
      topFeeds: [],
      lowFeeds: [],
      positiveKeywords: [],
      negativeKeywords: [],
      topAuthors: [],
      topDomains: [],
      preview: [],
      feeds: feedList,
    }
  }

  const feedEntries = Object.entries(profile.model.feeds).map(([id, entry]) => ({
    feedId: Number(id),
    ...entry,
  }))
  const topFeeds = [...feedEntries]
    .filter((f) => f.weight > 0.05)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 15)
  const lowFeeds = [...feedEntries]
    .filter((f) => f.weight < -0.1)
    .sort((a, b) => a.weight - b.weight)
    .slice(0, 12)

  const kwEntries = Object.entries(profile.model.keywords).map(([term, entry]) => ({
    term,
    ...entry,
  }))
  const positiveKeywords = kwEntries
    .filter((k) => k.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 32)
  const negativeKeywords = kwEntries
    .filter((k) => k.weight < 0)
    .sort((a, b) => a.weight - b.weight)
    .slice(0, 20)

  const topAuthors = Object.entries(profile.model.authors)
    .map(([key, entry]) => ({ key, ...entry }))
    .filter((a) => a.weight > 0.1)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 16)

  const topDomains = Object.entries(profile.model.domains)
    .map(([host, entry]) => ({ host, ...entry }))
    .filter((d) => d.weight > 0.1)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 20)

  const preview = ((previewRes.results || []) as any[]).map((r) => ({
    id: Number(r.id),
    feedId: Number(r.feed_id),
    feedTitle: String(r.feed_title || ''),
    title: String(r.title || ''),
    url: String(r.url || ''),
    author: r.author ?? null,
    source: r.source ?? null,
    publishedAt: r.published_at ?? null,
    tasteScore: Number(r.taste_score),
    tasteReasons: parseTasteReasons(r.taste_reasons),
    alsoIn: parseAlsoIn(r.also_in),
  }))

  return {
    trained: true,
    trainedAt: profile.trainedAt,
    morningThreshold: profile.morningThreshold,
    overrides: profile.overrides,
    stats: profile.stats,
    foldedDuplicates: Number(dedupeRow?.folded ?? 0),
    topFeeds,
    lowFeeds,
    positiveKeywords,
    negativeKeywords,
    topAuthors,
    topDomains,
    preview,
    feeds: feedList,
  }
})
