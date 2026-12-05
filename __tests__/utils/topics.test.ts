import {
  formatTopicLabel,
  isEligibleTopicSlug,
  scoreTopic,
  rankTopics,
  selectFeaturedTopics,
  type TopicMetrics,
} from '~/utils/topics'

const NOW = Date.parse('2026-12-05T18:00:00.000Z')

const metric = (slug: string, overrides: Partial<TopicMetrics> = {}): TopicMetrics => ({
  slug,
  feedCount: 3,
  flowingCount: 10,
  freshCount: 2,
  highInterestCount: 2,
  avgInterest: 1.0,
  recentActivity: 0,
  newestAt: '2026-12-05T10:00:00.000Z',
  ...overrides,
})

describe('formatTopicLabel', () => {
  it('uppercases well-known acronyms and capitalizes hyphenated slugs cleanly', () => {
    expect(formatTopicLabel('ai')).toBe('AI')
    expect(formatTopicLabel('long-reads')).toBe('Long reads')
    expect(formatTopicLabel('norway')).toBe('Norway')
    expect(formatTopicLabel('ios-dev')).toBe('iOS dev')
    expect(formatTopicLabel('ai-policy')).toBe('AI policy')
    expect(formatTopicLabel('   ')).toBe('')
  })
})

describe('isEligibleTopicSlug', () => {
  it('excludes reserved top-level routes and blank slugs', () => {
    expect(isEligibleTopicSlug('ai')).toBe(true)
    expect(isEligibleTopicSlug('long-reads')).toBe(true)
    expect(isEligibleTopicSlug('shelf')).toBe(false)
    expect(isEligibleTopicSlug('Sources')).toBe(false)
    expect(isEligibleTopicSlug('discover')).toBe(false)
    expect(isEligibleTopicSlug('')).toBe(false)
  })
})

describe('scoreTopic & rankTopics', () => {
  it('gives zero score to dormant topics with no flowing articles', () => {
    expect(scoreTopic(metric('leadership', { flowingCount: 0 }), NOW)).toBe(0)
  })

  it('prefers high-signal, fresh, reader-engaged AI over a noisy low-interest firehose', () => {
    const ai = metric('ai', {
      flowingCount: 24,
      freshCount: 9,
      highInterestCount: 10,
      avgInterest: 1.55,
      recentActivity: 8,
      newestAt: '2026-12-05T16:00:00.000Z',
    })
    const firehose = metric('news', {
      flowingCount: 280,
      freshCount: 25,
      highInterestCount: 1,
      avgInterest: 0.45,
      recentActivity: 0,
      newestAt: '2026-12-05T17:00:00.000Z',
    })

    expect(scoreTopic(ai, NOW)).toBeGreaterThan(scoreTopic(firehose, NOW))
  })

  it('marks only up to `limit` active non-reserved topics as featured', () => {
    const ranked = rankTopics(
      [
        metric('ai', { flowingCount: 30, freshCount: 10, avgInterest: 1.6, recentActivity: 6 }),
        metric('long-reads', { flowingCount: 20, freshCount: 6, avgInterest: 1.4 }),
        metric('tech', { flowingCount: 25, freshCount: 5, avgInterest: 1.2 }),
        metric('opinions', { flowingCount: 18, freshCount: 4, avgInterest: 1.15 }),
        metric('europe', { flowingCount: 12, freshCount: 3, avgInterest: 1.1 }),
        metric('comics', { flowingCount: 10, freshCount: 2, avgInterest: 1.0 }),
        metric('culture', { flowingCount: 8, freshCount: 1, avgInterest: 0.9 }),
        metric('leadership', { flowingCount: 0 }),
        metric('sources', { flowingCount: 99 }), // reserved route — excluded
      ],
      { limit: 6, nowMs: NOW },
    )

    expect(ranked.find((t) => t.slug === 'sources')).toBeUndefined()
    expect(ranked[0].slug).toBe('ai')
    expect(ranked.filter((t) => t.featured).map((t) => t.slug)).toHaveLength(6)
    expect(ranked.find((t) => t.slug === 'leadership')?.featured).toBe(false)
    expect(ranked.find((t) => t.slug === 'culture')?.featured).toBe(false)
  })
})

describe('selectFeaturedTopics', () => {
  const ranked = rankTopics(
    [
      metric('ai', { flowingCount: 30, freshCount: 10, avgInterest: 1.6 }),
      metric('long-reads', { flowingCount: 20, freshCount: 6, avgInterest: 1.4 }),
      metric('tech', { flowingCount: 25, freshCount: 5, avgInterest: 1.2 }),
      metric('opinions', { flowingCount: 18, freshCount: 4, avgInterest: 1.1 }),
      metric('europe', { flowingCount: 12, freshCount: 3, avgInterest: 1.0 }),
      metric('comics', { flowingCount: 10, freshCount: 2, avgInterest: 0.95 }),
      metric('norway', { flowingCount: 4, freshCount: 1, avgInterest: 0.9 }),
      metric('art', { flowingCount: 5, freshCount: 0, avgInterest: 0.85 }),
    ],
    { limit: 4, nowMs: NOW },
  )

  it('places pinned topics first and fills remaining slots dynamically up to limit', () => {
    const { featured, overflow } = selectFeaturedTopics(ranked, { pinned: ['norway'], limit: 4 })
    expect(featured.map((t) => t.slug)).toEqual(['norway', 'ai', 'long-reads', 'tech'])
    expect(overflow.map((t) => t.slug)).toEqual(['opinions', 'europe', 'comics', 'art'])
  })

  it('always keeps the currently viewed activeSlug visible even if it sits in overflow', () => {
    const { featured, overflow } = selectFeaturedTopics(ranked, { activeSlug: 'art', limit: 4 })
    expect(featured.map((t) => t.slug)).toEqual(['ai', 'long-reads', 'tech', 'opinions', 'art'])
    expect(overflow.map((t) => t.slug)).not.toContain('art')
  })
})
