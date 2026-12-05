import { RESERVED_ROUTES } from '~/utils/routes'

/**
 * Dynamic topic selection ("passe utplukk") for the Deck and Sidebar.
 *
 * A topic is any non-reserved user Tag attached to active feeds. Rather than
 * dumping every tag in a static wall (including dormant or noisy ones), we
 * score each topic on live flow, freshness (last 72h), TypeSafe interest
 * quality, and the reader's own recent saves/highlights/good-reads, then
 * surface a calm handful (`FEATURED_LIMIT`) that shifts naturally over time.
 */

export const TOPIC_DEFAULTS = {
  /** Number of topics shown in the primary strip and sidebar by default. */
  FEATURED_LIMIT: 6,
  /** Articles published within this window count as "fresh" momentum. */
  FRESH_WINDOW_HOURS: 72,
  /** TypeSafe Jev interest threshold for a standout piece. */
  HIGH_INTEREST_THRESHOLD: 1.25,
  /** Engagement lookback window (saves, highlights, good reads) in days. */
  ACTIVITY_WINDOW_DAYS: 30,
  /** Storage key for user-pinned topics (client-side preference). */
  PINNED_STORAGE_KEY: 'reader:pinnedTopics',
} as const

export interface TopicMetrics {
  slug: string
  feedCount: number
  flowingCount: number
  freshCount: number
  highInterestCount: number
  avgInterest: number
  recentActivity: number
  newestAt: string | null
}

export interface TopicSummary extends TopicMetrics {
  label: string
  score: number
  featured: boolean
}

const UPPERCASE_TOKENS = new Set([
  'ai',
  'ml',
  'llm',
  'llms',
  'mcp',
  'api',
  'ux',
  'ui',
  'rss',
  'css',
  'sql',
  'gpu',
  'vr',
  'ar',
  'xr',
  'eu',
  'us',
  'uk',
  'hn',
  'os',
  'db',
])

const SPECIAL_LABELS: Record<string, string> = {
  ios: 'iOS',
  macos: 'macOS',
  devops: 'DevOps',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  openai: 'OpenAI',
  github: 'GitHub',
}

/**
 * Turn a tag slug into a calm, editorial display label while keeping URLs
 * exact: "ai" → "AI", "long-reads" → "Long reads", "norway" → "Norway".
 */
export function formatTopicLabel(slug: string): string {
  const trimmed = slug.trim()
  if (!trimmed) return ''
  const parts = trimmed.split(/[-_\s]+/).filter(Boolean)
  return parts
    .map((part, index) => {
      const lower = part.toLowerCase()
      if (SPECIAL_LABELS[lower]) return SPECIAL_LABELS[lower]
      if (UPPERCASE_TOKENS.has(lower)) return lower.toUpperCase()
      if (index === 0) return lower.charAt(0).toUpperCase() + lower.slice(1)
      return lower
    })
    .join(' ')
}

/** True when a tag slug can safely link to `/:tag`. */
export function isEligibleTopicSlug(slug: string): boolean {
  const normalized = slug.trim().toLowerCase()
  return normalized.length > 0 && !RESERVED_ROUTES.has(normalized)
}

/**
 * Dynamic relevance score for one topic. Pure and deterministic given `nowMs`.
 *
 * Volume is compressed logarithmically so high-volume news/culture feeds do
 * not bury smaller high-signal topics (AI, essays, Europe, Norway). Freshness,
 * TypeSafe interest quality, and recent saves/highlights lift what matters
 * right now.
 */
export function scoreTopic(topic: TopicMetrics, nowMs: number = Date.now()): number {
  if (topic.flowingCount <= 0) return 0

  const volume = Math.log1p(Math.min(topic.flowingCount, 60))
  const freshness = Math.log1p(Math.min(topic.freshCount, 20)) * 1.15

  let recencyBonus = 0
  if (topic.newestAt) {
    const newestMs = Date.parse(topic.newestAt)
    if (!Number.isNaN(newestMs)) {
      const ageHours = Math.max(0, (nowMs - newestMs) / 3_600_000)
      if (ageHours <= 24) recencyBonus = 1.25
      else if (ageHours <= 72) recencyBonus = 0.7
      else if (ageHours <= 168) recencyBonus = 0.25
    }
  }

  const interestDelta = Number.isFinite(topic.avgInterest) ? topic.avgInterest - 1.0 : 0
  const quality = interestDelta * 3.0 + Math.log1p(Math.max(0, topic.highInterestCount)) * 0.9
  const affinity = Math.log1p(Math.min(Math.max(0, topic.recentActivity), 30)) * 0.8

  return Math.max(0, Math.round((volume + freshness + recencyBonus + quality + affinity) * 1000) / 1000)
}

/**
 * Score, filter, and sort all topics, marking the dynamic top `limit` active
 * topics as `featured`.
 */
export function rankTopics(
  raw: TopicMetrics[],
  opts: { limit?: number; nowMs?: number } = {},
): TopicSummary[] {
  const limit = opts.limit ?? TOPIC_DEFAULTS.FEATURED_LIMIT
  const nowMs = opts.nowMs ?? Date.now()

  const scored = raw
    .filter((t) => isEligibleTopicSlug(t.slug))
    .map((t) => ({
      ...t,
      label: formatTopicLabel(t.slug),
      score: scoreTopic(t, nowMs),
      featured: false,
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      if (b.flowingCount !== a.flowingCount) return b.flowingCount - a.flowingCount
      return a.slug.localeCompare(b.slug)
    })

  let picked = 0
  for (const t of scored) {
    if (picked < limit && t.flowingCount > 0) {
      t.featured = true
      picked++
    }
  }

  return scored
}

/**
 * Pick the visible strip/sidebar list ("passe utplukk"):
 *  1. Pinned topics (in pin order, if they exist)
 *  2. Remaining slots filled by the highest-ranked active topics up to `limit`
 *  3. If the user is currently viewing a non-featured topic (`activeSlug`),
 *     append it so the active chip is always visible.
 */
export function selectFeaturedTopics(
  topics: readonly TopicSummary[],
  opts: { pinned?: readonly string[]; activeSlug?: string | null; limit?: number } = {},
): { featured: TopicSummary[]; overflow: TopicSummary[] } {
  const limit = opts.limit ?? TOPIC_DEFAULTS.FEATURED_LIMIT
  const pinnedLower = (opts.pinned ?? []).map((s) => s.toLowerCase())
  const activeLower = opts.activeSlug?.trim().toLowerCase() || null

  const bySlug = new Map<string, TopicSummary>()
  for (const t of topics) bySlug.set(t.slug.toLowerCase(), t)

  const featured: TopicSummary[] = []
  const picked = new Set<string>()

  // 1. Pinned topics first (respect user's pin order)
  for (const slug of pinnedLower) {
    const topic = bySlug.get(slug)
    if (topic && !picked.has(slug)) {
      featured.push(topic)
      picked.add(slug)
    }
  }

  // 2. Dynamic top active topics to fill up to `limit`
  for (const topic of topics) {
    if (featured.length >= limit) break
    const key = topic.slug.toLowerCase()
    if (picked.has(key) || topic.flowingCount <= 0) continue
    featured.push(topic)
    picked.add(key)
  }

  // 3. Ensure active topic is always visible in the strip
  if (activeLower && !picked.has(activeLower)) {
    const activeTopic = bySlug.get(activeLower)
    if (activeTopic) {
      featured.push(activeTopic)
      picked.add(activeLower)
    }
  }

  // Overflow: remaining topics that either have flowing articles or are attached to feeds
  const overflow = topics.filter((t) => !picked.has(t.slug.toLowerCase()) && t.flowingCount > 0)

  return { featured, overflow }
}
