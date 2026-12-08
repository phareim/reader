/**
 * Cross-source deduplication engine across ALL of a user's feeds (RSS, Found,
 * email newsletters, YouTube, manual).
 *
 * When the same story arrives from multiple sources:
 * 1. One primary canonical article survives in the Deck/Grid (preferring the
 *    publisher's own full RSS essay over a link-blog blurb or bare bookmark).
 * 2. Secondary duplicates are stored with `canonical_article_id = winner.id`
 *    and `is_read = 1` (with `read_at = NULL` so reading stats stay honest),
 *    preserving their `guid` so sync/collectors never re-fetch them.
 * 3. The canonical article gains the secondary source in `also_in` (JSON) so
 *    it gets a cross-source convergence boost in the personal taste model AND
 *    a clear "Also in <source>" surfacing tag.
 */

import type { H3Event } from 'h3'
import type { AlsoInSource } from '~/types'
import { getD1 } from '~/server/utils/cloudflare'
import { isDedupableUrlNorm, normalizeTitleKey } from '~/server/utils/urlNormalize'
import { parseAlsoIn } from '~/utils/tasteModel'

const MAX_ALSO_IN = 6
const TITLE_DUP_WINDOW_MS = 72 * 3_600_000

export interface CanonicalCandidate {
  id: number
  feedId: number
  feedTitle: string
  feedKind: string | null
  title: string
  url: string
  urlNorm: string | null
  source: string | null
  summary: string | null
  imageUrl: string | null
  fullTextStatus: string | null
  publishedAt: string | null
  isRead: number
  alsoIn: string | null
}

/**
 * Choose which article row should be the primary canonical card when two or
 * more feeds carry the same story. Pure and deterministic.
 *
 * Priority:
 * 1. Already read/starred/saved history stays primary when sweeping unread
 *    copies? (For unread sweeps all rows are unread; prefer richer publisher
 *    RSS over Found/link-blog stubs.)
 * 2. Primary publisher RSS beats Found/email stubs when both have content.
 * 3. Higher richness: fetched full text, has lead image, longer summary.
 * 4. Link-blogs whose `full_text_status='skipped'` (e.g. Daring Fireball)
 *    yield to the actual publisher's RSS feed when both carry the same URL.
 * 5. Tie-breaker: lower article id (earlier arrival).
 */
export function pickCanonicalWinner(group: readonly CanonicalCandidate[]): CanonicalCandidate {
  const rankOf = (a: CanonicalCandidate): number => {
    let score = 0
    // Regular RSS beats Found stubs when both carry the same page
    if (a.feedKind === 'rss') score += 20
    else if (a.source === 'email') score += 16
    else if (a.feedKind === 'found') score += 10

    // Fetched full text or non-skipped RSS publisher beats link-blog stub
    if (a.fullTextStatus === 'fetched') score += 15
    else if (a.fullTextStatus === 'pending' && a.feedKind === 'rss') score += 8
    // A feed whose host matches the article URL's host is the primary publisher
    if (a.urlNorm && a.feedTitle) {
      const urlHost = a.urlNorm.split('/')[0] || ''
      const titleSlug = a.feedTitle.toLowerCase().replace(/[^a-z0-9]/g, '')
      const hostBase = urlHost.split('.')[0] || ''
      if (hostBase.length >= 4 && titleSlug.includes(hostBase)) score += 12
    }
    if (a.imageUrl) score += 6
    if (a.summary && a.summary.length > 140) score += 4
    return score
  }

  return [...group].sort((a, b) => {
    const diff = rankOf(b) - rankOf(a)
    if (diff !== 0) return diff
    return a.id - b.id
  })[0]
}

/** Merge a secondary source into an existing `also_in` array (idempotent, capped). */
export function appendAlsoIn(
  existing: readonly AlsoInSource[],
  addition: AlsoInSource,
): AlsoInSource[] {
  const duplicate = existing.some(
    (e) =>
      (e.articleId && addition.articleId && e.articleId === addition.articleId) ||
      (e.feedId === addition.feedId && (e.source || null) === (addition.source || null)),
  )
  if (duplicate) return [...existing]
  return [...existing, addition].slice(0, MAX_ALSO_IN)
}

export interface CrossSourceMatch {
  id: number
  feedId: number
  feedTitle: string
  source: string | null
  isRead: boolean
  alsoIn: AlsoInSource[]
}

/**
 * Look for an existing canonical article owned by `userId` that matches the
 * incoming article across ANY feed (by `url_norm`, or conservatively by exact
 * normalized title across a DIFFERENT feed within ±72h).
 *
 * Returns null if no match or if `urlNorm` is not dedupable (e.g. a bare
 * homepage like `mux.com/`).
 */
export async function findCrossSourceMatch(
  event: H3Event,
  opts: {
    userId: string
    incomingFeedId: number
    urlNorm: string | null
    title?: string | null
    publishedAt?: Date | string | null
  },
): Promise<CrossSourceMatch | null> {
  const db = getD1(event)

  // 1. Exact url_norm match across all user feeds (preferring a different feed)
  if (isDedupableUrlNorm(opts.urlNorm)) {
    const row = await db.prepare(
      `
      SELECT a.id, a.feed_id, f.title AS feed_title, a.source, a.is_read, a.also_in
      FROM "Article" a
      JOIN "Feed" f ON f.id = a.feed_id
      WHERE f.user_id = ?
        AND a.url_norm = ?
        AND a.canonical_article_id IS NULL
      ORDER BY (a.feed_id != ?) DESC, a.is_read ASC, a.id ASC
      LIMIT 1
      `,
    ).bind(opts.userId, opts.urlNorm, opts.incomingFeedId).first<any>()

    if (row && Number(row.feed_id) !== opts.incomingFeedId) {
      return {
        id: Number(row.id),
        feedId: Number(row.feed_id),
        feedTitle: String(row.feed_title || ''),
        source: row.source ?? null,
        isRead: Boolean(row.is_read),
        alsoIn: parseAlsoIn(row.also_in),
      }
    }
  }

  // 2. Conservative exact-title match across OTHER feeds within ±72 hours
  const titleKey = normalizeTitleKey(opts.title)
  if (titleKey) {
    const pubMs = opts.publishedAt
      ? (opts.publishedAt instanceof Date ? opts.publishedAt.getTime() : Date.parse(opts.publishedAt))
      : Date.now()
    const refMs = Number.isNaN(pubMs) ? Date.now() : pubMs
    const sinceIso = new Date(refMs - TITLE_DUP_WINDOW_MS).toISOString()
    const untilIso = new Date(refMs + TITLE_DUP_WINDOW_MS).toISOString()

    const candidates = await db.prepare(
      `
      SELECT a.id, a.feed_id, f.title AS feed_title, a.title, a.source, a.is_read, a.also_in
      FROM "Article" a
      JOIN "Feed" f ON f.id = a.feed_id
      WHERE f.user_id = ?
        AND a.feed_id != ?
        AND a.canonical_article_id IS NULL
        AND COALESCE(a.published_at, a.created_at) >= ?
        AND COALESCE(a.published_at, a.created_at) <= ?
      ORDER BY a.id ASC
      LIMIT 250
      `,
    ).bind(opts.userId, opts.incomingFeedId, sinceIso, untilIso).all()

    for (const r of (candidates.results || []) as any[]) {
      if (normalizeTitleKey(r.title) === titleKey) {
        return {
          id: Number(r.id),
          feedId: Number(r.feed_id),
          feedTitle: String(r.feed_title || ''),
          source: r.source ?? null,
          isRead: Boolean(r.is_read),
          alsoIn: parseAlsoIn(r.also_in),
        }
      }
    }
  }

  return null
}

/**
 * Record a newly arrived cross-source duplicate onto its canonical row's
 * `also_in` metadata.
 */
export async function recordAlsoInOnCanonical(
  event: H3Event,
  canonicalId: number,
  existingAlsoIn: readonly AlsoInSource[],
  addition: AlsoInSource,
): Promise<AlsoInSource[]> {
  const merged = appendAlsoIn(existingAlsoIn, addition)
  if (merged.length === existingAlsoIn.length) return merged
  const db = getD1(event)
  await db.prepare('UPDATE "Article" SET also_in = ? WHERE id = ?').bind(
    JSON.stringify(merged),
    canonicalId,
  ).run()
  return merged
}

/**
 * Batch lookup of existing canonical articles owned by `userId` in OTHER feeds
 * matching any of `urlNorms`. Chunked at 85 params to respect D1's 100-param
 * ceiling. Returns a map `urlNorm -> CrossSourceMatch`.
 */
export async function findUserCrossFeedMatchesBatch(
  event: H3Event,
  userId: string,
  incomingFeedId: number,
  urlNorms: readonly (string | null | undefined)[],
): Promise<Map<string, CrossSourceMatch>> {
  const result = new Map<string, CrossSourceMatch>()
  const unique = Array.from(
    new Set(urlNorms.filter((n): n is string => Boolean(n && isDedupableUrlNorm(n)))),
  )
  if (!unique.length) return result

  const db = getD1(event)
  const CHUNK = 85
  for (let i = 0; i < unique.length; i += CHUNK) {
    const slice = unique.slice(i, i + CHUNK)
    const ph = slice.map(() => '?').join(',')
    const res = await db.prepare(
      `
      SELECT a.id, a.feed_id, f.title AS feed_title, a.source, a.is_read, a.also_in, a.url_norm
      FROM "Article" a
      JOIN "Feed" f ON f.id = a.feed_id
      WHERE f.user_id = ?
        AND a.feed_id != ?
        AND a.canonical_article_id IS NULL
        AND a.url_norm IN (${ph})
      ORDER BY a.is_read ASC, a.id ASC
      `,
    ).bind(userId, incomingFeedId, ...slice).all()

    for (const r of (res.results || []) as any[]) {
      const key = String(r.url_norm || '')
      if (!key || result.has(key)) continue
      result.set(key, {
        id: Number(r.id),
        feedId: Number(r.feed_id),
        feedTitle: String(r.feed_title || ''),
        source: r.source ?? null,
        isRead: Boolean(r.is_read),
        alsoIn: parseAlsoIn(r.also_in),
      })
    }
  }
  return result
}

/**
 * Sweep a user's current unread canonical articles and fold cross-feed
 * duplicates (same dedupable `url_norm` OR identical normalized title across
 * distinct feeds within ±72h) into a single canonical card with `also_in`.
 */
export async function sweepUnreadDuplicates(
  event: H3Event,
  userId: string,
): Promise<{
  groupsFolded: number
  duplicatesFolded: number
  updatedCanonicalIds: number[]
}> {
  const db = getD1(event)
  const res = await db.prepare(
    `
    SELECT
      a.id, a.feed_id, f.title AS feed_title, f.kind AS feed_kind,
      a.title, a.url, a.url_norm, a.source, a.summary, a.image_url,
      a.full_text_status, COALESCE(a.published_at, a.created_at) AS published_at,
      a.is_read, a.also_in
    FROM "Article" a
    JOIN "Feed" f ON f.id = a.feed_id
    WHERE f.user_id = ?
      AND a.is_read = 0
      AND a.canonical_article_id IS NULL
    ORDER BY COALESCE(a.published_at, a.created_at) DESC
    LIMIT 2000
    `,
  ).bind(userId).all()

  const rows: CanonicalCandidate[] = ((res.results || []) as any[]).map((r) => ({
    id: Number(r.id),
    feedId: Number(r.feed_id),
    feedTitle: String(r.feed_title || ''),
    feedKind: r.feed_kind ?? null,
    title: String(r.title || ''),
    url: String(r.url || ''),
    urlNorm: r.url_norm ?? null,
    source: r.source ?? null,
    summary: r.summary ?? null,
    imageUrl: r.image_url ?? null,
    fullTextStatus: r.full_text_status ?? null,
    publishedAt: r.published_at ?? null,
    isRead: Number(r.is_read || 0),
    alsoIn: r.also_in ?? null,
  }))

  // 1. Group by exact dedupable url_norm (requiring ≥2 distinct feeds OR Found dup)
  const byUrl = new Map<string, CanonicalCandidate[]>()
  for (const row of rows) {
    if (!isDedupableUrlNorm(row.urlNorm)) continue
    const list = byUrl.get(row.urlNorm!) || []
    list.push(row)
    byUrl.set(row.urlNorm!, list)
  }

  const foldedIds = new Set<number>()
  const statements: any[] = []
  const updatedCanonicalIds = new Set<number>()
  let groupsFolded = 0
  let duplicatesFolded = 0

  const foldGroup = (group: CanonicalCandidate[]) => {
    const alive = group.filter((g) => !foldedIds.has(g.id))
    const distinctFeeds = new Set(alive.map((g) => g.feedId))
    if (alive.length < 2 || distinctFeeds.size < 2) return

    const winner = pickCanonicalWinner(alive)
    let alsoIn = parseAlsoIn(winner.alsoIn)
    const losers = alive.filter((g) => g.id !== winner.id)

    for (const loser of losers) {
      foldedIds.add(loser.id)
      alsoIn = appendAlsoIn(alsoIn, {
        articleId: loser.id,
        feedId: loser.feedId,
        feedTitle: loser.feedTitle,
        source: loser.source,
        url: loser.url,
      })
      // Fold any transitive also_in carried by the loser
      for (const nested of parseAlsoIn(loser.alsoIn)) {
        alsoIn = appendAlsoIn(alsoIn, nested)
      }
      // Mark loser folded + read (read_at stays NULL so reading stats stay honest)
      statements.push(
        db.prepare(
          'UPDATE "Article" SET canonical_article_id = ?, is_read = 1 WHERE id = ?',
        ).bind(winner.id, loser.id),
      )
      duplicatesFolded++
    }

    winner.alsoIn = JSON.stringify(alsoIn)
    statements.push(
      db.prepare('UPDATE "Article" SET also_in = ? WHERE id = ?').bind(winner.alsoIn, winner.id),
    )
    updatedCanonicalIds.add(winner.id)
    groupsFolded++
  }

  for (const group of byUrl.values()) {
    if (group.length >= 2) foldGroup(group)
  }

  // 2. Group remaining alive rows by exact normalized title across distinct feeds within ±72h
  const byTitle = new Map<string, CanonicalCandidate[]>()
  for (const row of rows) {
    if (foldedIds.has(row.id)) continue
    const key = normalizeTitleKey(row.title)
    if (!key) continue
    const list = byTitle.get(key) || []
    list.push(row)
    byTitle.set(key, list)
  }

  for (const group of byTitle.values()) {
    if (group.length < 2) continue
    // Split into ±72h time clusters so recurring columns months apart never collide
    const sorted = [...group].sort(
      (a, b) => (Date.parse(a.publishedAt || '') || 0) - (Date.parse(b.publishedAt || '') || 0),
    )
    let cluster: CanonicalCandidate[] = [sorted[0]]
    for (let i = 1; i < sorted.length; i++) {
      const prevT = Date.parse(cluster[cluster.length - 1].publishedAt || '') || 0
      const curT = Date.parse(sorted[i].publishedAt || '') || 0
      if (Math.abs(curT - prevT) <= TITLE_DUP_WINDOW_MS) {
        cluster.push(sorted[i])
      } else {
        if (cluster.length >= 2) foldGroup(cluster)
        cluster = [sorted[i]]
      }
    }
    if (cluster.length >= 2) foldGroup(cluster)
  }

  const BATCH = 60
  for (let i = 0; i < statements.length; i += BATCH) {
    await db.batch(statements.slice(i, i + BATCH))
  }

  return {
    groupsFolded,
    duplicatesFolded,
    updatedCanonicalIds: Array.from(updatedCanonicalIds),
  }
}
