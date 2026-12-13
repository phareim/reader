import { getAuthenticatedUser } from '~/server/utils/auth'
import { getLinkedSource, ensureFreshCredentials } from '~/server/utils/linkedSources'
import { refreshXToken } from '~/server/utils/xOauth'
import { buildIncludeMaps, type XIncludeMaps } from '~/server/utils/xRender'

/**
 * GET /api/sources/x/timeline — Authenticated proxy for the user's X reverse-chronological
 * Following home timeline (`GET /2/users/:id/timelines/reverse_chronological`).
 *
 * Accepts either a session cookie or `X-MCP-Token`, reuses the user's already-linked
 * OAuth 2.0 user-context credentials (which include `tweet.read users.read offline.access`),
 * and persists any rotated refresh token straight back to D1 so nothing collides with
 * `POST /api/internal/sync-sources`.
 *
 * Single page per call (default 40, capped 5..100) to keep X per-post API spend bounded.
 */

const ALLOWED_EXCLUDES = new Set(['replies', 'retweets'])

function normalizeTimelineTweet(t: any, maps: XIncludeMaps) {
  const { usersById, tweetsById, mediaByKey } = maps
  const poster = usersById.get(t.author_id) || {}
  const refs = t.referenced_tweets || []
  const retweetRef = refs.find((r: any) => r.type === 'retweeted')
  const quotedRef = refs.find((r: any) => r.type === 'quoted')

  const isRetweet = Boolean(retweetRef)
  const coreTweet = (retweetRef && tweetsById.get(retweetRef.id)) || t
  const coreAuthor = usersById.get(coreTweet.author_id) || poster

  const article = coreTweet.article || t.article || null
  const text = (
    article?.plain_text ||
    coreTweet.note_tweet?.text ||
    coreTweet.text ||
    t.note_tweet?.text ||
    t.text ||
    ''
  ).trim()

  let quoted: {
    id: string
    authorHandle: string
    authorName: string
    text: string
    url: string
  } | null = null
  const coreQuotedRef = (coreTweet.referenced_tweets || []).find((r: any) => r.type === 'quoted') || quotedRef
  if (coreQuotedRef) {
    const qt = tweetsById.get(coreQuotedRef.id)
    if (qt) {
      const qa = usersById.get(qt.author_id) || {}
      quoted = {
        id: qt.id,
        authorHandle: qa.username ? `@${qa.username}` : qt.author_id || '',
        authorName: qa.name || '',
        text: (qt.article?.plain_text || qt.note_tweet?.text || qt.text || '').trim(),
        url: `https://x.com/${qa.username || 'i'}/status/${qt.id}`,
      }
    }
  }

  const rawUrls = coreTweet.entities?.urls || t.entities?.urls || []
  const links = Array.from(
    new Set(
      rawUrls
        .map((u: any) => u?.expanded_url)
        .filter(
          (u: any): u is string =>
            typeof u === 'string' &&
            /^https?:\/\//.test(u) &&
            !/\/(photo|video)\/\d/.test(u) &&
            !u.includes('/status/')
        )
    )
  )

  const mediaKeys = coreTweet.attachments?.media_keys || t.attachments?.media_keys || []
  const media = mediaKeys
    .map((k: string) => mediaByKey.get(k))
    .filter(Boolean)
    .map((m: any) => ({
      type: m.type || 'photo',
      url: m.type === 'photo' ? m.url : m.preview_image_url || m.url || null,
      alt: m.alt_text || '',
    }))
    .filter((m: any) => Boolean(m.url))

  const pm = coreTweet.public_metrics || t.public_metrics || {}
  const handleSlug = coreAuthor.username || 'i'

  return {
    id: coreTweet.id || t.id,
    timelineId: t.id,
    url: `https://x.com/${handleSlug}/status/${coreTweet.id || t.id}`,
    authorHandle: coreAuthor.username ? `@${coreAuthor.username}` : coreTweet.author_id || '',
    authorName: coreAuthor.name || '',
    isRetweet,
    retweetedBy: isRetweet && poster.username ? `@${poster.username}` : null,
    articleTitle: article?.title ? String(article.title).trim() : null,
    text,
    quoted,
    links,
    media,
    metrics: {
      likes: Number(pm.like_count ?? 0),
      retweets: Number(pm.retweet_count ?? 0),
      replies: Number(pm.reply_count ?? 0),
      quotes: Number(pm.quote_count ?? 0),
      bookmarks: Number(pm.bookmark_count ?? 0),
      impressions: Number(pm.impression_count ?? 0),
    },
    lang: coreTweet.lang || t.lang || null,
    createdAt: t.created_at || coreTweet.created_at || null,
  }
}

export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event)
  setResponseHeader(event, 'Cache-Control', 'private, no-store')

  const row = await getLinkedSource(event, user.id, 'x')
  if (!row || !row.external_id) {
    throw createError({ statusCode: 404, statusMessage: 'X account is not linked' })
  }

  const query = getQuery(event)
  const rawLimit = Number(query.limit ?? 40)
  const limit = Number.isFinite(rawLimit) ? Math.max(5, Math.min(100, Math.round(rawLimit))) : 40

  const rawHours = query.hours !== undefined ? Number(query.hours) : 24
  const hours = Number.isFinite(rawHours) ? Math.max(1, Math.min(168, rawHours)) : 24

  const excludeRaw = query.exclude === undefined ? 'replies' : String(query.exclude)
  const excludes = excludeRaw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => ALLOWED_EXCLUDES.has(s))

  let creds
  try {
    creds = await ensureFreshCredentials(event, row, refreshXToken)
  } catch (err: any) {
    throw createError({
      statusCode: 502,
      statusMessage: String(err?.message || 'Failed to refresh X credentials').slice(0, 300),
    })
  }

  const params = new URLSearchParams({
    max_results: String(limit),
    start_time: new Date(Date.now() - hours * 3600_000).toISOString(),
    expansions:
      'author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id,article.cover_media',
    'tweet.fields':
      'id,text,note_tweet,article,created_at,lang,public_metrics,entities,referenced_tweets,attachments,conversation_id',
    'user.fields': 'id,name,username',
    'media.fields': 'media_key,type,url,preview_image_url,alt_text',
  })
  if (excludes.length) params.set('exclude', excludes.join(','))

  const res = await fetch(
    `https://api.x.com/2/users/${encodeURIComponent(row.external_id)}/timelines/reverse_chronological?${params}`,
    {
      headers: { Authorization: `Bearer ${creds.access_token}` },
      signal: AbortSignal.timeout(20_000),
    }
  )
  const j: any = await res.json().catch(() => ({}))
  if (!res.ok) {
    const status = res.status === 429 ? 429 : res.status === 401 || res.status === 403 ? res.status : 502
    throw createError({
      statusCode: status,
      statusMessage: `X timeline ${res.status}: ${JSON.stringify(j).slice(0, 260)}`,
    })
  }

  const maps = buildIncludeMaps(j.includes)
  const posts = (Array.isArray(j.data) ? j.data : []).map((t: any) => normalizeTimelineTweet(t, maps))

  return {
    handle: row.handle,
    count: posts.length,
    fetchedAt: new Date().toISOString(),
    nextToken: j.meta?.next_token ?? null,
    posts,
  }
})
