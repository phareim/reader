import {
  diversifyFeedOrder,
  extractKeywords,
  normalizeOverrides,
  scoreArticleWithTaste,
  trainPersonalTasteModel,
  type SflTrainingIdea,
  type TasteTrainingArticle,
} from '~/utils/tasteModel'
import { tasteBoost, interestBoost } from '~/utils/decay'

const NOW = Date.parse('2026-12-08T10:00:00Z')

function makeArticle(overrides: Partial<TasteTrainingArticle>): TasteTrainingArticle {
  return {
    id: 1,
    feedId: 10,
    feedTitle: 'Thoughtful Essays',
    title: 'How agentic engineering changes team leadership',
    summary: 'Organizations adopting AI coding agents need clearer architecture boundaries.',
    author: 'Kent Beck',
    url: 'https://kentbeck.example/agentic-teams',
    tags: ['ai', 'leadership'],
    publishedAt: '2026-12-01T08:00:00Z',
    isRead: false,
    readAt: null,
    readProgress: 0,
    restedAt: null,
    skippedAt: null,
    sflIdeaId: null,
    isStarredGoodRead: false,
    isSaved: false,
    highlightCount: 0,
    engagedAt: '2026-12-02T08:00:00Z',
    ...overrides,
  }
}

describe('personal taste model', () => {
  it('trains positive weights from stars, highlights, saves, deep reads, and SFL saves while penalizing skipped firehoses', () => {
    const history: TasteTrainingArticle[] = [
      // Strong positive history on feed 10 + Kent Beck + agentic leadership
      makeArticle({ id: 1, isStarredGoodRead: true, highlightCount: 2 }),
      makeArticle({ id: 2, isSaved: true, title: 'Agentic engineering workflows for small teams' }),
      makeArticle({ id: 3, sflIdeaId: 'sfl-1', title: 'Organizational AI gaps and leadership' }),
      makeArticle({ id: 4, readProgress: 0.85, title: 'Deep essay on AI safety and democracy' }),
      // Noisy firehose feed 99 that user repeatedly skips
      ...Array.from({ length: 18 }, (_, i) =>
        makeArticle({
          id: 100 + i,
          feedId: 99,
          feedTitle: 'Gadget Deals Wire',
          title: `Black Friday gadget discount promo deal #${i + 1}`,
          summary: 'Limited time coupon discount on smartphone accessories and headphones.',
          author: 'Deals Staff',
          url: `https://deals.example/promo-${i}`,
          tags: ['deals'],
          isRead: true,
          readAt: '2026-12-05T08:00:00Z',
          skippedAt: i < 8 ? '2026-12-05T08:00:00Z' : null,
          readProgress: 0,
          engagedAt: null,
        }),
      ),
    ]

    const sflSaves: SflTrainingIdea[] = [
      {
        id: 'sfl-a',
        type: 'page',
        title: 'Human Needs and Agentic Systems',
        url: 'https://martinfowler.com/articles/agentic-systems.html',
        summary: 'How software architecture adapts to autonomous coding agents.',
        createdAt: NOW - 3 * 86_400_000,
      },
      {
        id: 'sfl-b',
        type: 'quote',
        title: 'AI can produce code. Organizations still have to produce software.',
        url: 'https://martinfowler.com/articles/org-software.html',
        createdAt: NOW - 2 * 86_400_000,
      },
      // Machine-generated ai-news digests must be excluded
      {
        id: 'sfl-digest',
        type: 'note',
        title: 'Daily gadget discount roundup',
        tags: ['ai-news'],
        createdAt: NOW - 86_400_000,
      },
    ]

    const { model, stats } = trainPersonalTasteModel(history, sflSaves, { nowMs: NOW })

    expect(stats.stars).toBe(1)
    expect(stats.highlights).toBe(2)
    expect(stats.saves).toBe(1)
    expect(stats.elevates).toBe(1)
    expect(stats.deepReads).toBe(1)
    expect(stats.sflSaves).toBe(2)
    expect(stats.explicitSkips).toBe(8)
    expect(stats.triageSkips).toBe(10)

    expect(model.feeds['10'].weight).toBeGreaterThan(0.4)
    expect(model.feeds['99'].weight).toBeLessThan(-0.3)
    expect(model.domains['martinfowler.com']?.sflCount).toBe(2)
    expect(model.domains['martinfowler.com']?.weight).toBeGreaterThan(0.3)

    // Score a matching essay vs a noisy gadget deal
    const gem = scoreArticleWithTaste(
      {
        feedId: 10,
        feedTitle: 'Thoughtful Essays',
        title: 'Why agentic workflows reshape software organizations',
        summary: 'New research from teams adopting autonomous coding agents.',
        author: 'Kent Beck',
        url: 'https://martinfowler.com/articles/new-piece',
        tags: ['ai', 'leadership'],
        alsoIn: [{ articleId: 500, feedId: 1, feedTitle: 'Daring Fireball', url: 'https://daringfireball.net/x' }],
      },
      model,
    )

    const noise = scoreArticleWithTaste(
      {
        feedId: 99,
        feedTitle: 'Gadget Deals Wire',
        title: 'Holiday smartphone coupon discount deal',
        summary: 'Save 20% on headphones accessories today.',
        author: 'Deals Staff',
        url: 'https://deals.example/holiday',
        tags: ['deals'],
      },
      model,
    )

    expect(gem.score).toBeGreaterThan(80)
    expect(noise.score).toBeLessThan(35)
    expect(gem.reasons.some((r) => r.code === 'cross_source' && r.label.includes('Daring Fireball'))).toBe(true)
    expect(gem.reasons.some((r) => r.code === 'sfl_domain' || r.code === 'sfl_topic' || r.code === 'feed_favorite')).toBe(true)
  })

  it('applies manual user boosts and mutes transparently on top of learned weights', () => {
    const overrides = normalizeOverrides({
      boostFeeds: [5],
      muteFeeds: [5, 8], // feed 5 boost wins conflict cleanly
      boostKeywords: ['compiler'],
      muteKeywords: ['crypto'],
    })
    expect(overrides.boostFeeds).toEqual([5])
    expect(overrides.muteFeeds).toEqual([8])

    const boosted = scoreArticleWithTaste(
      {
        feedId: 5,
        feedTitle: 'Systems Notes',
        title: 'Writing a tiny compiler in TypeScript',
        url: 'https://sys.example/compiler',
      },
      null,
      overrides,
    )
    const muted = scoreArticleWithTaste(
      {
        feedId: 8,
        feedTitle: 'Hype Feed',
        title: 'New crypto token launches',
        url: 'https://hype.example/token',
      },
      null,
      overrides,
    )

    expect(boosted.score).toBeGreaterThan(75)
    expect(boosted.reasons[0].code).toBe('user_boost')
    expect(muted.score).toBeLessThan(15)
    expect(muted.reasons.some((r) => r.code === 'user_mute')).toBe(true)
  })

  it('supports Norwegian Unicode tokens and filters English/Norwegian stopwords', () => {
    const { terms } = extractKeywords('Hvordan kunstig intelligens endrer læring og sikkerhet i Norge')
    expect(terms.has('kunstig')).toBe(true)
    expect(terms.has('læring')).toBe(true)
    expect(terms.has('sikkerhet')).toBe(true)
    expect(terms.has('hvordan')).toBe(false)
    expect(terms.has('og')).toBe(false)
  })

  it('diversifies feed runs so one noisy feed never holds more than 2 consecutive slots', () => {
    const input = [
      { id: 1, feedId: 1 },
      { id: 2, feedId: 1 },
      { id: 3, feedId: 1 },
      { id: 4, feedId: 1 },
      { id: 5, feedId: 2 },
      { id: 6, feedId: 3 },
    ]
    const out = diversifyFeedOrder(input, 2)
    expect(out.map((x) => x.id)).toEqual([1, 2, 5, 3, 4, 6])
  })

  it('computes tasteBoost across 0..100 and falls back to interestBoost when unscored', () => {
    expect(tasteBoost(0)).toBeCloseTo(0.45, 5)
    expect(tasteBoost(100)).toBeCloseTo(1.8, 5)
    expect(tasteBoost(50)).toBeCloseTo(1.125, 5)
    expect(tasteBoost(null, 1.5)).toBeCloseTo(interestBoost(1.5), 5)
    expect(tasteBoost(undefined, null)).toBeCloseTo(1.0, 5)
  })
})
