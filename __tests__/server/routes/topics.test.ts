/** @jest-environment node */
import { fakeD1, makeEvent, callHandler, authAs, MCP_HEADER } from '~/__tests__/mocks/nitro'
import getTopics from '~/server/api/topics/index.get'

const user = { id: 'user-1', email: 'petter@example.com', name: 'Petter' }

describe('GET /api/topics', () => {
  it('ranks active non-reserved topics using flow, freshness, interest, and recent activity', async () => {
    const db = fakeD1(authAs(user, (call) => {
      if (/FROM "Tag" t\s+JOIN "FeedTag" ft/.test(call.sql)) {
        return [
          {
            slug: 'news',
            feed_count: 3,
            flowing_count: 150,
            fresh_count: 20,
            high_interest_count: 1,
            avg_interest: 0.45,
            newest_at: new Date().toISOString(),
          },
          {
            slug: 'ai',
            feed_count: 18,
            flowing_count: 42,
            fresh_count: 12,
            high_interest_count: 14,
            avg_interest: 1.62,
            newest_at: new Date().toISOString(),
          },
          {
            slug: 'shelf', // reserved route — must be dropped
            feed_count: 2,
            flowing_count: 9,
            fresh_count: 3,
            high_interest_count: 2,
            avg_interest: 1.5,
            newest_at: new Date().toISOString(),
          },
          {
            slug: 'leadership',
            feed_count: 2,
            flowing_count: 0,
            fresh_count: 0,
            high_interest_count: 0,
            avg_interest: null,
            newest_at: null,
          },
        ]
      }
      if (/FROM "SavedArticle" sa/.test(call.sql)) {
        return [{ slug: 'ai', activity: 11 }]
      }
    }))

    const { status, body } = await callHandler(
      getTopics,
      makeEvent({ url: '/api/topics', headers: MCP_HEADER, db }),
    )

    expect(status).toBe(200)
    expect(body.topics.map((t: any) => t.slug)).toEqual(['ai', 'news', 'leadership'])
    expect(body.topics[0]).toMatchObject({
      slug: 'ai',
      label: 'AI',
      flowingCount: 42,
      freshCount: 12,
      recentActivity: 11,
      featured: true,
    })
    expect(body.topics.find((t: any) => t.slug === 'shelf')).toBeUndefined()
    expect(body.topics.find((t: any) => t.slug === 'leadership')?.featured).toBe(false)
    expect(body.featuredSlugs).toEqual(['ai', 'news'])
  })

  it('rejects unauthenticated requests with 401', async () => {
    const db = fakeD1(() => null)
    const { status } = await callHandler(getTopics, makeEvent({ url: '/api/topics', db }))
    expect(status).toBe(401)
  })
})
