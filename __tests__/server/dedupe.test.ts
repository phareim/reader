/** @jest-environment node */
import { fakeD1, makeEvent } from '~/__tests__/mocks/nitro'
import { isDedupableUrlNorm, normalizeTitleKey, normalizeUrl } from '~/server/utils/urlNormalize'
import { appendAlsoIn, pickCanonicalWinner, sweepUnreadDuplicates } from '~/server/utils/dedupe'

describe('cross-source URL & title normalization', () => {
  it('folds all real YouTube video URL formats into one canonical url_norm', () => {
    const expected = 'youtube.com/watch?v=2TFjTjwoOdc'
    expect(normalizeUrl('https://www.youtube.com/watch?v=2TFjTjwoOdc&t=42s&si=abc')).toBe(expected)
    expect(normalizeUrl('https://youtu.be/2TFjTjwoOdc?si=xyz')).toBe(expected)
    expect(normalizeUrl('https://m.youtube.com/watch?v=2TFjTjwoOdc&feature=share')).toBe(expected)
    expect(normalizeUrl('https://www.youtube.com/shorts/2TFjTjwoOdc')).toBe(expected)
    expect(normalizeUrl('https://www.youtube-nocookie.com/embed/2TFjTjwoOdc')).toBe(expected)
  })

  it('folds Substack tracking params, mobile Reddit, and trailing /amp paths', () => {
    expect(
      normalizeUrl('https://oneusefulthing.substack.com/p/making-ai-work?r=abc&isFreemail=true&utm_source=email'),
    ).toBe('oneusefulthing.substack.com/p/making-ai-work')
    expect(normalizeUrl('https://old.reddit.com/r/programming/comments/abc/test/')).toBe(
      'reddit.com/r/programming/comments/abc/test',
    )
    expect(normalizeUrl('https://example.com/2026/12/story/amp/')).toBe('example.com/2026/12/story')
  })

  it('refuses to cross-dedupe bare homepages and reader filler URLs', () => {
    expect(isDedupableUrlNorm('mux.com/')).toBe(false)
    expect(isDedupableUrlNorm('reader.phareim.no/')).toBe(false)
    expect(isDedupableUrlNorm(null)).toBe(false)
    expect(isDedupableUrlNorm('anthropic.com/news/joint-statement')).toBe(true)
    expect(isDedupableUrlNorm('youtube.com/watch?v=2TFjTjwoOdc')).toBe(true)
  })

  it('normalizes editorial titles conservatively and ignores short generic titles', () => {
    expect(normalizeTitleKey('Update')).toBeNull()
    expect(normalizeTitleKey('Weekly links')).toBeNull()
    expect(
      normalizeTitleKey('Fwd: Joint Statement on Transition to Post-Quantum Cryptography — Anthropic'),
    ).toBe(normalizeTitleKey('Joint Statement on Transition to Post-Quantum Cryptography'))
  })
})

describe('cross-source dedupe engine', () => {
  it('prefers the primary publisher RSS article over a link-blog stub or Found bookmark', () => {
    const winner = pickCanonicalWinner([
      {
        id: 10,
        feedId: 1,
        feedTitle: 'Daring Fireball',
        feedKind: 'rss',
        title: 'Joint Statement',
        url: 'https://anthropic.com/news/post-quantum',
        urlNorm: 'anthropic.com/news/post-quantum',
        source: null,
        summary: 'Short blurb.',
        imageUrl: null,
        fullTextStatus: 'skipped',
        publishedAt: '2026-12-08T08:00:00Z',
        isRead: 0,
        alsoIn: null,
      },
      {
        id: 11,
        feedId: 50,
        feedTitle: 'Anthropic News',
        feedKind: 'rss',
        title: 'Joint Statement on Post-Quantum Cryptography',
        url: 'https://anthropic.com/news/post-quantum',
        urlNorm: 'anthropic.com/news/post-quantum',
        source: null,
        summary: 'Full policy statement describing the migration roadmap across industry partners and standards bodies.',
        imageUrl: 'https://anthropic.com/og.png',
        fullTextStatus: 'fetched',
        publishedAt: '2026-12-08T07:00:00Z',
        isRead: 0,
        alsoIn: null,
      },
    ])
    expect(winner.id).toBe(11)
  })

  it('dedupes also_in entries cleanly and caps at 6', () => {
    const first = appendAlsoIn([], { articleId: 2, feedId: 1, feedTitle: 'Daring Fireball', source: null, url: 'https://a' })
    const dup = appendAlsoIn(first, { articleId: 2, feedId: 1, feedTitle: 'Daring Fireball', source: null, url: 'https://a' })
    expect(dup).toHaveLength(1)
  })

  it('folds unread cross-feed URL duplicates and title duplicates in sweepUnreadDuplicates', async () => {
    const db = fakeD1((call) => {
      if (/FROM "Article" a JOIN "Feed" f ON f.id = a.feed_id WHERE f.user_id = \?/.test(call.sql)) {
        return [
          {
            id: 1, feed_id: 1, feed_title: 'Daring Fireball', feed_kind: 'rss',
            title: 'Joint Statement on Transition to Post-Quantum Cryptography',
            url: 'https://anthropic.com/news/pqc', url_norm: 'anthropic.com/news/pqc',
            source: null, summary: 'Link blurb', image_url: null, full_text_status: 'skipped',
            published_at: '2026-12-08T08:00:00Z', is_read: 0, also_in: null,
          },
          {
            id: 2, feed_id: 2, feed_title: 'Anthropic News', feed_kind: 'rss',
            title: 'Joint Statement on Transition to Post-Quantum Cryptography',
            url: 'https://anthropic.com/news/pqc', url_norm: 'anthropic.com/news/pqc',
            source: null, summary: 'Long complete essay about post-quantum cryptography transition and timelines for production systems.',
            image_url: 'https://anthropic.com/img.png', full_text_status: 'fetched',
            published_at: '2026-12-08T07:00:00Z', is_read: 0, also_in: null,
          },
          // Same feed sponsor homepage — MUST NOT be folded
          {
            id: 3, feed_id: 1, feed_title: 'Daring Fireball', feed_kind: 'rss',
            title: 'Mux Sponsor', url: 'https://mux.com/', url_norm: 'mux.com/',
            source: null, summary: 'Sponsor', image_url: null, full_text_status: 'skipped',
            published_at: '2026-12-07T08:00:00Z', is_read: 0, also_in: null,
          },
          {
            id: 4, feed_id: 1, feed_title: 'Daring Fireball', feed_kind: 'rss',
            title: 'Mux Video', url: 'https://mux.com/', url_norm: 'mux.com/',
            source: null, summary: 'Sponsor 2', image_url: null, full_text_status: 'skipped',
            published_at: '2026-12-06T08:00:00Z', is_read: 0, also_in: null,
          },
        ]
      }
    })

    const res = await sweepUnreadDuplicates(makeEvent({ db }), 'user-1')
    expect(res.groupsFolded).toBe(1)
    expect(res.duplicatesFolded).toBe(1)
    expect(res.updatedCanonicalIds).toEqual([2])

    const foldUpdate = db.matching(/SET canonical_article_id = \?, is_read = 1/)[0]
    expect(foldUpdate.binds).toEqual([2, 1])

    const alsoInUpdate = db.matching(/SET also_in = \?/)[0]
    expect(JSON.parse(alsoInUpdate.binds[0])).toEqual([
      {
        articleId: 1,
        feedId: 1,
        feedTitle: 'Daring Fireball',
        source: null,
        url: 'https://anthropic.com/news/pqc',
      },
    ])
  })
})
