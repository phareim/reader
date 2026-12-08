/** @jest-environment node */
import {
  fakeD1, fakeBucket, makeEvent, callHandler, mockFetch, authAs, SESSION_COOKIE,
} from '~/__tests__/mocks/nitro'
import listArticles from '~/server/api/articles/index.get'
import markRead from '~/server/api/articles/[id]/read.patch'
import skipArticle from '~/server/api/articles/[id]/skip.post'
import getTaste from '~/server/api/taste/index.get'
import retrainTaste from '~/server/api/taste/retrain.post'
import patchOverrides from '~/server/api/taste/overrides.patch'
import internalTrainTaste from '~/server/api/internal/train-taste.post'
import addSmart from '~/server/api/feeds/add-smart.post'

jest.mock('~/server/utils/addFeed', () => ({ addFeedForUser: jest.fn() }))

const user = { id: 'user-1', email: 'petter@example.com', name: 'Petter' }

let net: ReturnType<typeof mockFetch>
afterEach(() => net?.restore())

describe('skip and read triage signals', () => {
  it('POST /api/articles/:id/skip records skipped_at for unread/skimmed articles', async () => {
    const db = fakeD1(authAs(user, (call) => {
      if (/UPDATE "Article" SET skipped_at/.test(call.sql)) return { meta: { changes: 1 } }
    }))
    const { status, body } = await callHandler(
      skipArticle,
      makeEvent({ method: 'POST', headers: SESSION_COOKIE, params: { id: '42' }, db }),
    )
    expect(status).toBe(200)
    expect(body).toEqual({ success: true })
    expect(db.matching(/SET skipped_at = CASE/)).toHaveLength(1)
  })

  it('PATCH /api/articles/:id/read with skipped: true stamps skipped_at only when read_progress < 0.15', async () => {
    const db = fakeD1(authAs(user, (call) => {
      if (/UPDATE "Article" SET is_read = 1/.test(call.sql)) return { meta: { changes: 1 } }
    }))
    const { status } = await callHandler(
      markRead,
      makeEvent({
        method: 'PATCH',
        headers: SESSION_COOKIE,
        params: { id: '42' },
        body: { isRead: true, skipped: true },
        db,
      }),
    )
    expect(status).toBe(200)
    const upd = db.matching(/UPDATE "Article"/)[0]
    expect(upd.sql).toContain('skipped_at = CASE WHEN COALESCE(read_progress, 0) < 0.15')
  })
})

describe('GET /api/articles morning surfacing', () => {
  it('applies morning threshold filter, diversifies feeds, and returns taste metadata when surface=morning', async () => {
    const rows = [
      {
        id: 1, feed_id: 10, guid: 'g1', title: 'Top 1', url: 'https://a.example/1',
        author: null, summary: 'S', image_url: null, full_text_status: 'pending',
        published_at: '2026-12-08T08:00:00Z', is_read: 0, is_starred: 0, read_at: null,
        read_progress: 0, feed_title: 'Feed A', feed_favicon: null, feed_kind: 'rss',
        taste_score: 88, taste_reasons: JSON.stringify([{ code: 'sfl_domain', label: 'Saved in SFL', impact: 0.7 }]),
        also_in: JSON.stringify([{ articleId: 9, feedId: 2, feedTitle: 'Found', source: 'x-bookmark', url: 'https://x.com/1' }]),
      },
      {
        id: 2, feed_id: 10, guid: 'g2', title: 'Top 2', url: 'https://a.example/2',
        author: null, summary: 'S', image_url: null, full_text_status: 'pending',
        published_at: '2026-12-08T07:00:00Z', is_read: 0, is_starred: 0, read_at: null,
        read_progress: 0, feed_title: 'Feed A', feed_favicon: null, feed_kind: 'rss',
        taste_score: 82, taste_reasons: null, also_in: null,
      },
      {
        id: 3, feed_id: 10, guid: 'g3', title: 'Top 3', url: 'https://a.example/3',
        author: null, summary: 'S', image_url: null, full_text_status: 'pending',
        published_at: '2026-12-08T06:00:00Z', is_read: 0, is_starred: 0, read_at: null,
        read_progress: 0, feed_title: 'Feed A', feed_favicon: null, feed_kind: 'rss',
        taste_score: 79, taste_reasons: null, also_in: null,
      },
      {
        id: 4, feed_id: 20, guid: 'g4', title: 'Other Feed Pick', url: 'https://b.example/4',
        author: null, summary: 'S', image_url: null, full_text_status: 'pending',
        published_at: '2026-12-08T05:00:00Z', is_read: 0, is_starred: 0, read_at: null,
        read_progress: 0, feed_title: 'Feed B', feed_favicon: null, feed_kind: 'rss',
        taste_score: 76, taste_reasons: null, also_in: null,
      },
    ]

    const db = fakeD1(authAs(user, (call) => {
      if (/^SELECT id FROM "Feed" WHERE user_id = \?$/.test(call.sql)) return [{ id: 10 }, { id: 20 }]
      if (/SELECT morning_threshold FROM "TasteProfile"/.test(call.sql)) return { morning_threshold: 55 }
      if (/SELECT COUNT\(\*\) AS n FROM "Article"/.test(call.sql)) return { n: 12 }
      if (/FROM "Article" a JOIN "Feed" f/.test(call.sql)) return rows
    }))

    const { status, body } = await callHandler(
      listArticles,
      makeEvent({ url: '/api/articles?isRead=false&decay=true&surface=morning&limit=20', headers: SESSION_COOKIE, db }),
    )

    expect(status).toBe(200)
    expect(body.hasTasteProfile).toBe(true)
    expect(body.surfaceMode).toBe('morning')
    expect(body.morningThreshold).toBe(55)
    expect(body.filteredOutCount).toBe(12)
    // Feed A had 3 consecutive rows — diversity interleaves Feed B into slot 3
    expect(body.articles.map((a: any) => a.id)).toEqual([1, 2, 4, 3])
    expect(body.articles[0].tasteScore).toBe(88)
    expect(body.articles[0].tasteReasons[0].label).toBe('Saved in SFL')
    expect(body.articles[0].alsoIn[0].feedTitle).toBe('Found')
  })
})

describe('Taste APIs (/api/taste and /api/internal/train-taste)', () => {
  it('GET /api/taste returns untrained shape cleanly before first train', async () => {
    const db = fakeD1(authAs(user, (call) => {
      if (/COUNT\(\*\) AS folded/.test(call.sql)) return { folded: 3 }
      if (/SELECT id, title, kind FROM "Feed"/.test(call.sql)) return [{ id: 1, title: 'Blog', kind: 'rss' }]
    }))
    const { status, body } = await callHandler(getTaste, makeEvent({ headers: SESSION_COOKIE, db }))
    expect(status).toBe(200)
    expect(body.trained).toBe(false)
    expect(body.foldedDuplicates).toBe(3)
    expect(body.feeds).toEqual([{ id: 1, title: 'Blog', kind: 'rss' }])
  })

  it('POST /api/taste/retrain sweeps duplicates, pulls SFL saves for personal accounts, trains model, and scores unread articles', async () => {
    net = mockFetch((call) => {
      if (call.url.startsWith('https://sfl.test/api/ideas')) {
        return new Response(
          JSON.stringify({
            ideas: [
              {
                id: 'sfl-1',
                type: 'page',
                title: 'Organizational AI Architecture',
                url: 'https://martinfowler.com/articles/org-ai.html',
                summary: 'Designing teams for agentic engineering',
                created_at: Date.now(),
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return undefined
    })

    const db = fakeD1(authAs(user, (call) => {
      if (/LEFT JOIN "GoodRead"/.test(call.sql)) {
        return [{
          id: 10, feed_id: 1, feed_title: 'Great Blog', title: 'Agentic engineering patterns',
          summary: 'Deep dive into autonomous agents', author: 'Alice', url: 'https://great.example/1',
          url_norm: 'great.example/1', published_at: '2026-12-01T00:00:00Z',
          is_read: 1, read_at: '2026-12-01T08:00:00Z', read_progress: 0.9, rested_at: null,
          skipped_at: null, sfl_idea_id: null, is_good_read: 1, is_saved: 1, highlight_count: 1,
          engaged_at: '2026-12-01T08:00:00Z',
        }]
      }
      if (/WHERE f\.user_id = \? AND a\.is_read = 0 AND a\.canonical_article_id IS NULL/.test(call.sql)) {
        return [{
          id: 20, feed_id: 1, feed_title: 'Great Blog', feed_kind: 'rss', half_life_hours: 720,
          title: 'Agentic engineering patterns part 2', summary: 'Follow-up essay', author: 'Alice',
          url: 'https://great.example/2', source: null, interest: 1.7, also_in: null,
        }]
      }
    }))

    const { status, body } = await callHandler(
      retrainTaste,
      makeEvent({
        method: 'POST',
        headers: SESSION_COOKIE,
        config: {
          personalEmails: 'petter@example.com',
          sflApiUrl: 'https://sfl.test',
          sflApiKey: 'sfl-secret',
        },
        db,
      }),
    )
    expect(status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.scoredCount).toBe(1)
    expect(body.stats.sflSaves).toBe(1)
    expect(db.matching(/INSERT INTO "TasteProfile"/)).toHaveLength(1)
    expect(db.matching(/SET taste_score = \?, taste_reasons = \?/)).toHaveLength(1)
  })

  it('PATCH /api/taste/overrides validates payload and persists overrides + threshold', async () => {
    const bad = await callHandler(
      patchOverrides,
      makeEvent({ method: 'PATCH', headers: SESSION_COOKIE, body: { morningThreshold: 5 }, db: fakeD1(authAs(user)) }),
    )
    expect(bad.status).toBe(400)

    const db = fakeD1(authAs(user, (call) => {
      if (/FROM "TasteProfile"/.test(call.sql)) {
        return {
          user_id: user.id,
          model_json: JSON.stringify({
            version: 1, trainedAt: '2026-12-08T00:00:00Z', baseRate: 0.2,
            feeds: {}, authors: {}, domains: {}, tags: {}, keywords: {},
          }),
          stats_json: JSON.stringify({
            stars: 1, highlights: 0, saves: 0, elevates: 0, deepReads: 0,
            sflSaves: 0, explicitSkips: 0, triageSkips: 0, faded: 0, totalExamples: 1,
          }),
          overrides_json: null,
          morning_threshold: 52,
          trained_at: '2026-12-08T00:00:00Z',
        }
      }
    }))
    const ok = await callHandler(
      patchOverrides,
      makeEvent({
        method: 'PATCH',
        headers: SESSION_COOKIE,
        body: { morningThreshold: 62, overrides: { boostKeywords: ['agentic'], muteKeywords: ['deals'] } },
        db,
      }),
    )
    expect(ok.status).toBe(200)
    expect(ok.body.morningThreshold).toBe(62)
    expect(ok.body.overrides.boostKeywords).toEqual(['agentic'])
    expect(ok.body.overrides.muteKeywords).toEqual(['deals'])
  })

  it('POST /api/internal/train-taste requires cron Bearer secret and trains all users with feeds', async () => {
    const unauth = await callHandler(
      internalTrainTaste,
      makeEvent({ method: 'POST', config: { cronKey: 'secret-cron' }, db: fakeD1() }),
    )
    expect(unauth.status).toBe(401)

    const db = fakeD1((call) => {
      if (/SELECT DISTINCT u\.id, u\.email/.test(call.sql)) return [{ id: 'u1', email: 'a@example.com' }]
    })
    const ok = await callHandler(
      internalTrainTaste,
      makeEvent({
        method: 'POST',
        headers: { authorization: 'Bearer secret-cron' },
        config: { cronKey: 'secret-cron' },
        db,
      }),
    )
    expect(ok.status).toBe(200)
    expect(ok.body.users).toBe(1)
  })
})

describe('POST /api/feeds/add-smart YouTube video capture', () => {
  it('captures a YouTube watch URL cleanly via oEmbed without falling into unknown', async () => {
    net = mockFetch((call) => {
      if (call.url.startsWith('https://www.youtube.com/oembed')) {
        return new Response(
          JSON.stringify({
            title: 'Intro to Large Language Models',
            author_name: 'Andrej Karpathy',
            thumbnail_url: 'https://i.ytimg.com/vi/2TFjTjwoOdc/hqdefault.jpg',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (call.url === 'https://www.youtube.com/watch?v=2TFjTjwoOdc') {
        return new Response(
          `<html><script>{"shortDescription":"00:00 Intro\\n10:00 Training"}</script></html>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      return undefined
    })

    const { status, body } = await callHandler(
      addSmart,
      makeEvent({
        method: 'POST',
        headers: SESSION_COOKIE,
        body: { url: 'https://youtu.be/2TFjTjwoOdc?si=share' },
        db: fakeD1(authAs(user)),
        bucket: fakeBucket(),
      }),
    )

    expect(status).toBe(200)
    expect(body.type).toBe('article_detected')
    expect(body.article.title).toBe('Intro to Large Language Models')
    expect(body.article.author).toBe('Andrej Karpathy')
    expect(body.article.url).toBe('https://www.youtube.com/watch?v=2TFjTjwoOdc')
    expect(body.article.imageUrl).toBe('https://i.ytimg.com/vi/2TFjTjwoOdc/hqdefault.jpg')
    expect(body.article.content).toContain('&amp;t=600s')
  })
})
