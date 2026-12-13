/** @jest-environment node */
/**
 * GET /api/sources/x/timeline — MCP/session-authed proxy for the user's
 * reverse-chronological X Following timeline using Reader's LinkedSource OAuth token.
 */
import { fakeD1, makeEvent, callHandler, authAs, MCP_HEADER } from '~/__tests__/mocks/nitro'
import getXTimeline from '~/server/api/sources/x/timeline.get'

const user = { id: 'user-1', email: 'petter@example.com', name: 'Petter' }

const origFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = origFetch
})

describe('GET /api/sources/x/timeline', () => {
  it('returns 401 when unauthenticated', async () => {
    const db = fakeD1(authAs(null))
    const res = await callHandler(getXTimeline, makeEvent({ url: '/api/sources/x/timeline', db }))
    expect(res.status).toBe(401)
  })

  it('returns 404 when X is not linked for the user', async () => {
    const db = fakeD1(authAs(user, () => null))
    const res = await callHandler(
      getXTimeline,
      makeEvent({ url: '/api/sources/x/timeline', headers: MCP_HEADER, db })
    )
    expect(res.status).toBe(404)
  })

  it('fetches and normalizes reverse_chronological posts with fresh token (clamps limit & expands RT/note/quote)', async () => {
    const nowSec = Math.floor(Date.now() / 1000)
    const linkedRow = {
      id: 7,
      user_id: user.id,
      source: 'x',
      external_id: '7474972',
      handle: 'phareim',
      credentials: JSON.stringify({
        access_token: 'fresh-tok',
        refresh_token: 'ref-1',
        obtained_at: nowSec,
        expires_in: 7200,
      }),
      last_sync_at: null,
      last_error: null,
    }
    const db = fakeD1(
      authAs(user, (call) => {
        if (/FROM "LinkedSource" WHERE user_id = \? AND source = \?/.test(call.sql)) return linkedRow
      })
    )

    const seenUrls: string[] = []
    globalThis.fetch = jest.fn(async (input: any, init: any) => {
      seenUrls.push(String(input))
      expect(init.headers.Authorization).toBe('Bearer fresh-tok')
      return new Response(
        JSON.stringify({
          data: [
            {
              id: '2001',
              author_id: '10',
              created_at: '2026-12-13T21:00:00.000Z',
              text: 'RT @orig: truncated…',
              referenced_tweets: [{ type: 'retweeted', id: '1999' }],
              lang: 'en',
            },
            {
              id: '2002',
              author_id: '20',
              created_at: '2026-12-13T20:30:00.000Z',
              text: 'Short preview',
              note_tweet: { text: 'Full long-form note tweet body with real substance' },
              referenced_tweets: [{ type: 'quoted', id: '1888' }],
              entities: {
                urls: [
                  { expanded_url: 'https://example.com/deep-essay' },
                  { expanded_url: 'https://x.com/someone/status/1888' },
                ],
              },
              public_metrics: { like_count: 140, retweet_count: 22, reply_count: 8, quote_count: 5 },
              lang: 'en',
            },
          ],
          includes: {
            users: [
              { id: '10', username: 'booster', name: 'Booster' },
              { id: '11', username: 'orig', name: 'Orig Author' },
              { id: '20', username: 'writer', name: 'Deep Writer' },
              { id: '30', username: 'quoteddev', name: 'Quoted Dev' },
            ],
            tweets: [
              {
                id: '1999',
                author_id: '11',
                text: 'Full original post text without truncation',
                public_metrics: { like_count: 99, retweet_count: 12 },
                created_at: '2026-12-13T20:55:00.000Z',
              },
              {
                id: '1888',
                author_id: '30',
                text: 'Quoted take about agents',
              },
            ],
          },
          meta: { next_token: 'tok-next' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }) as any

    const res = await callHandler(
      getXTimeline,
      makeEvent({
        url: '/api/sources/x/timeline?limit=500&hours=12',
        headers: MCP_HEADER,
        db,
      })
    )

    expect(res.status).toBe(200)
    expect(seenUrls).toHaveLength(1)
    expect(seenUrls[0]).toContain('/2/users/7474972/timelines/reverse_chronological?')
    expect(seenUrls[0]).toContain('max_results=100')
    expect(seenUrls[0]).toContain('exclude=replies')

    expect(res.body.handle).toBe('phareim')
    expect(res.body.count).toBe(2)
    expect(res.body.nextToken).toBe('tok-next')
    expect(res.body.posts[0]).toMatchObject({
      id: '1999',
      authorHandle: '@orig',
      isRetweet: true,
      retweetedBy: '@booster',
      text: 'Full original post text without truncation',
      url: 'https://x.com/orig/status/1999',
    })
    expect(res.body.posts[1]).toMatchObject({
      id: '2002',
      authorHandle: '@writer',
      isRetweet: false,
      text: 'Full long-form note tweet body with real substance',
      links: ['https://example.com/deep-essay'],
      quoted: {
        id: '1888',
        authorHandle: '@quoteddev',
        text: 'Quoted take about agents',
      },
    })
    // No credential UPDATE when token is fresh
    expect(db.matching(/UPDATE "LinkedSource" SET credentials/)).toHaveLength(0)
  })

  it('refreshes near-expiry X token and persists the rotated refresh token to D1', async () => {
    const expiredAt = Math.floor(Date.now() / 1000) - 7000
    const linkedRow = {
      id: 9,
      user_id: user.id,
      source: 'x',
      external_id: '7474972',
      handle: 'phareim',
      credentials: JSON.stringify({
        access_token: 'old-tok',
        refresh_token: 'old-ref',
        obtained_at: expiredAt,
        expires_in: 7200,
      }),
      last_sync_at: null,
      last_error: null,
    }
    const db = fakeD1(
      authAs(user, (call) => {
        if (/FROM "LinkedSource" WHERE user_id = \? AND source = \?/.test(call.sql)) return linkedRow
      })
    )

    globalThis.fetch = jest.fn(async (input: any) => {
      const url = String(input)
      if (url.includes('/oauth2/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'rotated-access',
            refresh_token: 'rotated-refresh',
            expires_in: 7200,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(JSON.stringify({ data: [], includes: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as any

    const res = await callHandler(
      getXTimeline,
      makeEvent({
        url: '/api/sources/x/timeline?limit=25',
        headers: MCP_HEADER,
        config: { xClientId: 'cid', xClientSecret: 'csec' },
        db,
      })
    )

    expect(res.status).toBe(200)
    const updates = db.matching(/UPDATE "LinkedSource" SET credentials = \? WHERE id = \?/)
    expect(updates).toHaveLength(1)
    const saved = JSON.parse(updates[0].binds[0])
    expect(saved.access_token).toBe('rotated-access')
    expect(saved.refresh_token).toBe('rotated-refresh')
    expect(updates[0].binds[1]).toBe(9)
  })
})
